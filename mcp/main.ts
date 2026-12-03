// MCP_Server stdio entry (task 26.2, AC-R19.2, AC-R19.3, AC-R20.1, AC-R32.3). UNVERIFIED against Kiro and Postgres.
// Run: node --experimental-strip-types mcp/main.ts (the Kiro power's mcp.json starts it this way).
// Newline-delimited JSON-RPC 2.0 on stdin and stdout: one message per line, one reply line per request, none for a notification.
// stdout carries protocol messages only; every log line goes to stderr. Config comes from src/platform/config: DATABASE_URL (the
// ap_app pool), CONSENT_MASTER_KEY (verifier keys), APP_BASE_URL (receipt links in Drafts), SANDBOX_MODE, and MCP_KEY. A missing
// MCP_KEY does not stop the process: each call is then refused with the reason (AC-R19.3), which Kiro shows to the user.
// The process ends when stdin ends or on SIGTERM or SIGINT, after the reply in progress is written; then the pool is closed.
import { ConfigError, loadConfig, mcpKeyFromEnv, type Config } from "../src/platform/config/index.ts";
import { createLogger, type Logger } from "../src/platform/log/index.ts";
import { createPgClient, type PgClient } from "../src/pg-client.ts";
import { handleRpc } from "./rpc.ts";
import { createMcpServer, type McpServer } from "./server.ts";
import { createPgMcpDeps } from "./pg-adapters.ts";
import { isMain } from "../src/platform/entry/index.ts";

/** A longer line is answered with an error and not parsed. */
export const MAX_LINE_CHARS = 1_000_000;

/** What readFrames yields: one line without its line ending, or a marker for a line that passed MAX_LINE_CHARS. */
export type Frame = { line: string } | { tooLarge: true };

/**
 * Splits newline-delimited input into frames without holding an over-long line (CR2-R39.1, CR-M01). A line that passes
 * `maxChars` before its newline is dropped as it streams in and yields one `tooLarge` frame, so a client that never sends a
 * newline cannot make the process buffer without bound. CRLF line endings are accepted; a last line without a newline counts.
 */
export async function* readFrames(input: AsyncIterable<string | Uint8Array>, maxChars = MAX_LINE_CHARS): AsyncGenerator<Frame> {
  const decoder = new TextDecoder("utf-8");
  let pending = "";
  let dropping = false;
  const frame = (raw: string): Frame => ({ line: raw.endsWith("\r") ? raw.slice(0, -1) : raw });
  for await (const chunk of input) {
    let text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    for (;;) {
      const nl = text.indexOf("\n");
      if (nl < 0) break;
      const part = text.slice(0, nl);
      text = text.slice(nl + 1);
      if (dropping) {
        dropping = false;
        pending = "";
        continue;
      }
      const raw = pending + part;
      pending = "";
      // The line ending's CR does not count against the limit.
      yield raw.length - (raw.endsWith("\r") ? 1 : 0) > maxChars ? { tooLarge: true } : frame(raw);
    }
    if (dropping) continue;
    pending += text;
    if (pending.length > maxChars + 1) {
      pending = "";
      dropping = true;
      yield { tooLarge: true };
    }
  }
  const rest = pending + decoder.decode();
  if (!dropping && rest !== "") yield rest.length > maxChars ? { tooLarge: true } : frame(rest);
}

const rpcError = (id: unknown, code: number, message: string): string => JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** The id of a `ping` request, or undefined when the line is anything else. MCP clients ping to check the server is alive. */
function pingId(line: string): string | number | null | undefined {
  try {
    const m = JSON.parse(line) as { method?: unknown; id?: unknown };
    if (m && typeof m === "object" && m.method === "ping" && (typeof m.id === "string" || typeof m.id === "number" || m.id === null)) return m.id;
  } catch {
    // Not JSON: handleRpc answers with a parse error.
  }
  return undefined;
}

/** The reply line for one input line, or null for a notification. */
export async function answerLine(server: McpServer, key: string | null, line: string): Promise<string | null> {
  if (line.length > MAX_LINE_CHARS) return rpcError(null, -32600, "Request too large");
  const ping = pingId(line);
  if (ping !== undefined) return JSON.stringify({ jsonrpc: "2.0", id: ping, result: {} });
  return handleRpc(server, key, line);
}

/** Logs a failed tool call to the process log (stderr) and rethrows; handleRpc then answers "Internal error" without detail. */
export function withErrorLog(server: McpServer, log: Logger): McpServer {
  return {
    async call(key, tool, args) {
      try {
        return await server.call(key, tool, args);
      } catch (e) {
        log.log("error", "mcp tool call failed", { tool: String(tool).slice(0, 64), error: e instanceof Error ? e.message : "unknown error" });
        throw e;
      }
    },
  };
}

/**
 * Reads newline-delimited JSON-RPC from `input` and writes each reply with `write`, one request at a time, in order. Blank lines
 * are skipped and CRLF is accepted; an over-long line is answered with "Request too large" without being kept (readFrames).
 * Resolves when the input ends or `signal` aborts (after the reply in progress).
 */
export async function serveStdio(server: McpServer, key: string | null, input: NodeJS.ReadableStream, write: (line: string) => void, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  // Aborting ends the wait for the next chunk, so a signal stops the loop while stdin is still open.
  const aborted = new Promise<"aborted">((resolve) => signal?.addEventListener("abort", () => resolve("aborted"), { once: true }));
  const frames = readFrames(input as AsyncIterable<string | Uint8Array>);
  try {
    for (;;) {
      const next = await Promise.race([frames.next(), aborted]);
      if (next === "aborted" || next.done) break;
      const f = next.value;
      const reply = "tooLarge" in f ? rpcError(null, -32600, "Request too large") : f.line.trim() === "" ? null : await answerLine(server, key, f.line.trim());
      if (reply !== null) write(reply);
      if (signal?.aborted) break;
    }
  } finally {
    // Ends the generator (and its read of `input`) without waiting for more input.
    void frames.return(undefined);
  }
}

type SignalTarget = { once(event: string, listener: () => void): unknown; off(event: string, listener: () => void): unknown };

export interface MainIo {
  stdin: NodeJS.ReadableStream;
  /** Writes one protocol line (the newline is added by the writer). */
  stdout(line: string): void;
  /** Writes one log line. */
  stderr(line: string): void;
  config(): Config;
  mcpKey(): string | undefined;
  connect(config: Config): Promise<Pick<PgClient, "client" | "pool" | "close">>;
  signals?: SignalTarget;
}

export const processIo = (): MainIo => ({
  stdin: process.stdin,
  stdout: (line) => void process.stdout.write(`${line}\n`),
  stderr: (line) => void process.stderr.write(`${line}\n`),
  config: loadConfig,
  mcpKey: mcpKeyFromEnv,
  connect: (config) => createPgClient(config, { max: 4 }),
  signals: process,
});

/** Runs the server until stdin ends or a signal arrives. Returns the process exit code. */
export async function main(io: MainIo = processIo()): Promise<number> {
  const log = createLogger(io.stderr);
  let config: Config;
  try {
    config = io.config();
  } catch (e) {
    // ConfigError lists variable names only, never their values.
    log.log("error", "mcp server cannot start: invalid environment", { problems: e instanceof ConfigError ? e.problems : ["unreadable environment"] });
    return 1;
  }
  const key = io.mcpKey() ?? null;
  if (key === null) log.log("warn", "MCP_KEY is not set; every call will be refused until it is", {});
  const pg = await io.connect(config);
  const controller = new AbortController();
  const onSignal = () => controller.abort();
  for (const s of ["SIGTERM", "SIGINT"]) io.signals?.once(s, onSignal);
  try {
    const deps = createPgMcpDeps({
      lookup: pg.client,
      pool: pg.pool,
      masterKey: config.get("CONSENT_MASTER_KEY"),
      appBaseUrl: config.get("APP_BASE_URL"),
      sandboxMode: config.get("SANDBOX_MODE"),
    });
    const server = withErrorLog(createMcpServer(deps), log);
    log.log("info", "mcp server ready on stdio", {});
    await serveStdio(server, key, io.stdin, io.stdout, controller.signal);
    // After a signal stdin may still be open; destroying it lets the event loop end.
    (io.stdin as { destroy?: () => void }).destroy?.();
    log.log("info", controller.signal.aborted ? "mcp server stopping on signal" : "mcp server stopping: input ended", {});
    return 0;
  } finally {
    for (const s of ["SIGTERM", "SIGINT"]) io.signals?.off(s, onSignal);
    await pg.close().catch(() => undefined);
  }
}

if (isMain(import.meta.url)) {
  // stdout is the protocol channel: anything a module prints with console.log or console.info goes to stderr instead.
  console.log = console.error;
  console.info = console.error;
  console.debug = console.error;
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      process.stderr.write(`${JSON.stringify({ level: "error", msg: "mcp server failed", error: e instanceof Error ? e.message : "unknown error" })}\n`);
      process.exitCode = 1;
    },
  );
}
