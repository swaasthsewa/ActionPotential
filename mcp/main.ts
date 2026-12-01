// MCP_Server stdio entry (task 26.2, AC-R19.2, AC-R19.3, AC-R20.1, AC-R32.3). UNVERIFIED against Kiro and Postgres.
// Run: node --experimental-strip-types mcp/main.ts (the Kiro power's mcp.json starts it this way).
// Newline-delimited JSON-RPC 2.0 on stdin and stdout: one message per line, one reply line per request, none for a notification.
// stdout carries protocol messages only; every log line goes to stderr. Config comes from src/platform/config: DATABASE_URL (the
// ap_app pool), CONSENT_MASTER_KEY (verifier keys), APP_BASE_URL (receipt links in Drafts), SANDBOX_MODE, and MCP_KEY. A missing
// MCP_KEY does not stop the process: each call is then refused with the reason (AC-R19.3), which Kiro shows to the user.
// The process ends when stdin ends or on SIGTERM or SIGINT, after the reply in progress is written; then the pool is closed.
import { createInterface } from "node:readline";
import { ConfigError, loadConfig, mcpKeyFromEnv, type Config } from "../src/platform/config/index.ts";
import { createLogger, type Logger } from "../src/platform/log/index.ts";
import { createPgClient, type PgClient } from "../src/pg-client.ts";
import { handleRpc } from "./rpc.ts";
import { createMcpServer, type McpServer } from "./server.ts";
import { createPgMcpDeps } from "./pg-adapters.ts";

/** A longer line is answered with an error and not parsed. */
export const MAX_LINE_CHARS = 1_000_000;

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
 * are skipped and CRLF is accepted. Resolves when the input ends or `signal` aborts (after the reply in progress).
 */
export async function serveStdio(server: McpServer, key: string | null, input: NodeJS.ReadableStream, write: (line: string) => void, signal?: AbortSignal): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Infinity, terminal: false });
  const stop = () => rl.close();
  if (signal?.aborted) {
    rl.close();
    return;
  }
  signal?.addEventListener("abort", stop, { once: true });
  try {
    for await (const raw of rl) {
      const line = raw.trim();
      if (line === "") continue;
      const reply = await answerLine(server, key, line);
      if (reply !== null) write(reply);
      if (signal?.aborted) break;
    }
  } finally {
    signal?.removeEventListener("abort", stop);
    rl.close();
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

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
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
