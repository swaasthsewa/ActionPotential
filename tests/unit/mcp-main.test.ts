// MCP_Server stdio entry (task 26.2): AC-R19.2, AC-R19.3, AC-R19.8, AC-R20.1, AC-R32.3. Newline-delimited JSON-RPC framing over
// in-memory streams with fake ports; no database. stdout carries protocol lines only; logs go to stderr. CR-02 W3-L5 (CR2-R39.1):
// readFrames drops an over-long line while it streams in, so no line is held past MAX_LINE_CHARS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { answerLine, main, MAX_LINE_CHARS, readFrames, serveStdio, withErrorLog, type Frame, type MainIo } from "../../mcp/main.ts";
import { APP_CLICK_REFUSAL, BAD_KEY_MESSAGE, createMcpServer, NO_KEY_MESSAGE, type McpScope, type McpServer } from "../../mcp/server.ts";
import { PROTOCOL_VERSION } from "../../mcp/rpc.ts";
import { MCP_KEY_PREFIX, type McpKeyStore } from "../../src/modules/mcp-key/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import { createLogger } from "../../src/platform/log/index.ts";

const KEY = `${MCP_KEY_PREFIX}abcdefghijklmnopqrstuvwxyz012345`;
const WS = "11111111-1111-4111-8111-111111111111";
const ENV = {
  NODE_ENV: "test",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://app@localhost:5432/ap",
  AUTH_SECRET: "a".repeat(32),
  CONSENT_MASTER_KEY: "b".repeat(32),
};

/** A server over createMcpServer whose only data port is `today`; any other port throws if touched. */
function fakeServer(opts: { throwOnToday?: boolean } = {}) {
  const keys: McpKeyStore = { replace: async () => ({ replaced: false }), resolve: async (h) => (h.equals(hashToken(KEY)) ? { workspaceId: WS } : null) };
  const untouched = new Proxy({}, { get: () => () => Promise.reject(new Error("port not expected")) });
  const scope = {
    ctx: { workspaceId: WS, clockOffsetDays: 0 },
    sandbox: false,
    today: {
      reviewsWaiting: async () => {
        if (opts.throwOnToday) throw new Error("connection refused at 10.0.0.1");
        return 3;
      },
      draftsWaiting: async () => 0,
      people: async () => [],
      revivalCandidates: async () => 0,
    },
    events: { recent: async () => [] },
    people: untouched,
    directory: untouched,
    timeline: untouched,
    imports: untouched,
    consent: untouched,
    revival: untouched,
    drafts: untouched,
    verifier: untouched,
  } as unknown as McpScope;
  const scopes: string[] = [];
  const server = createMcpServer({ keys, scope: async (ws, fn) => (scopes.push(ws), fn(scope)) });
  return { server, scopes };
}

/** Feeds `input` (already framed) and returns the reply lines. */
async function run(server: McpServer, key: string | null, input: string): Promise<string[]> {
  const stdin = new PassThrough();
  const out: string[] = [];
  const done = serveStdio(server, key, stdin, (l) => out.push(l));
  stdin.end(input);
  await done;
  return out;
}
const msg = (o: Record<string, unknown>): string => `${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`;
const parse = (lines: string[]) => lines.map((l) => JSON.parse(l) as { id: unknown; result?: Record<string, unknown> & { content?: { text: string }[]; isError?: boolean }; error?: { code: number; message: string } });

test("initialize, tools/list and tools/call each get one reply line, in order, with matching ids", async () => {
  const { server } = fakeServer();
  const lines = await run(server, KEY, msg({ id: 1, method: "initialize", params: {} }) + msg({ id: 2, method: "tools/list" }) + msg({ id: "c", method: "tools/call", params: { name: "today", arguments: {} } }));
  assert.equal(lines.length, 3);
  for (const l of lines) assert.doesNotMatch(l, /\n/, "a reply is one line");
  const [init, list, call] = parse(lines);
  assert.equal(init.id, 1);
  assert.equal(init.result?.protocolVersion, PROTOCOL_VERSION);
  assert.equal(list.id, 2);
  assert.equal((list.result?.tools as unknown[]).length, 9);
  assert.equal(call.id, "c");
  assert.equal(call.result?.isError, false);
  assert.equal(JSON.parse(call.result!.content![0].text).reviewsWaiting, 3);
});

test("notifications get no reply; blank lines and CRLF are accepted", async () => {
  const { server } = fakeServer();
  const lines = await run(server, KEY, `${msg({ method: "notifications/initialized" })}\r\n\n   \n${msg({ id: 7, method: "tools/list" }).replace("\n", "\r\n")}`);
  assert.equal(lines.length, 1);
  assert.equal(parse(lines)[0].id, 7);
});

test("a line that is not JSON is answered with a parse error and the loop carries on", async () => {
  const { server } = fakeServer();
  const [bad, good] = parse(await run(server, KEY, `{not json\n${msg({ id: 2, method: "tools/list" })}`));
  assert.deepEqual(bad, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  assert.equal(good.id, 2);
});

test("ping is answered with an empty result; unknown methods with method not found", async () => {
  const { server } = fakeServer();
  const [ping, other] = parse(await run(server, KEY, msg({ id: 1, method: "ping" }) + msg({ id: 2, method: "resources/list" })));
  assert.deepEqual(ping.result, {});
  assert.equal(other.error?.code, -32601);
});

test("an oversized line is refused without being parsed", async () => {
  const { server } = fakeServer();
  const r = JSON.parse((await answerLine(server, KEY, "x".repeat(MAX_LINE_CHARS + 1)))!);
  assert.equal(r.error.code, -32600);
});

async function frames(chunks: (string | Uint8Array)[], max: number): Promise<Frame[]> {
  const out: Frame[] = [];
  async function* input() {
    for (const c of chunks) yield c;
  }
  for await (const f of readFrames(input(), max)) out.push(f);
  return out;
}

test("readFrames splits lines across chunks, strips CR and keeps a last line without a newline (CR2-R39.1)", async () => {
  assert.deepEqual(await frames(["ab", "c\r\nde", "f\n", "", "gh"], 10), [{ line: "abc" }, { line: "def" }, { line: "gh" }]);
  // A multi-byte character split between two byte chunks is decoded whole.
  const bytes = new TextEncoder().encode("नमस्ते\n");
  assert.deepEqual(await frames([bytes.slice(0, 4), bytes.slice(4)], 100), [{ line: "नमस्ते" }]);
});

test("readFrames drops an over-long line as it streams in and carries on with the next (CR2-R39.1)", async () => {
  // The long line arrives in many chunks and never in one piece: the reader yields one marker, not the text.
  const long = Array.from({ length: 50 }, () => "x".repeat(10));
  const out = await frames(["ok1\n", ...long, "tail\nok2\n"], 100);
  assert.deepEqual(out, [{ line: "ok1" }, { tooLarge: true }, { line: "ok2" }]);
  // Exactly at the limit is accepted; one more character is not.
  assert.deepEqual(await frames(["y".repeat(100) + "\n"], 100), [{ line: "y".repeat(100) }]);
  assert.deepEqual(await frames(["y".repeat(101) + "\n"], 100), [{ tooLarge: true }]);
  assert.deepEqual(await frames(["z".repeat(101)], 100), [{ tooLarge: true }]);
});

test("serveStdio answers an over-long line with Request too large and the next request still works", async () => {
  const { server } = fakeServer();
  const lines = parse(await run(server, KEY, `${"q".repeat(MAX_LINE_CHARS + 5)}\n${msg({ id: 3, method: "tools/list" })}`));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } });
  assert.equal(lines[1].id, 3);
});

test("a missing or unknown key is refused with the reason and reaches no data (AC-R19.3)", async () => {
  for (const [key, message] of [[null, NO_KEY_MESSAGE], [`${MCP_KEY_PREFIX}wrong`, BAD_KEY_MESSAGE]] as const) {
    const { server, scopes } = fakeServer();
    const [r] = parse(await run(server, key, msg({ id: 1, method: "tools/call", params: { name: "today" } })));
    assert.equal(r.result?.isError, true);
    assert.deepEqual(JSON.parse(r.result!.content![0].text), { refused: "auth", message });
    assert.deepEqual(scopes, []);
  }
});

test("approve, send and delete requests are refused as a click in the App (AC-R19.8)", async () => {
  const { server, scopes } = fakeServer();
  for (const name of ["approve_draft", "send_message", "delete_person"]) {
    const [r] = parse(await run(server, KEY, msg({ id: 1, method: "tools/call", params: { name } })));
    assert.deepEqual(JSON.parse(r.result!.content![0].text), { refused: "refused", message: APP_CLICK_REFUSAL });
  }
  assert.deepEqual(scopes, []);
});

test("a failing tool answers Internal error without detail and logs the failure to the log sink only", async () => {
  const { server } = fakeServer({ throwOnToday: true });
  const logs: string[] = [];
  const [r] = parse(await run(withErrorLog(server, createLogger((l) => logs.push(l))), KEY, msg({ id: 9, method: "tools/call", params: { name: "today" } })));
  assert.deepEqual(r.error, { code: -32603, message: "Internal error" });
  assert.equal(logs.length, 1);
  assert.equal(JSON.parse(logs[0]).msg, "mcp tool call failed");
});

test("an abort ends the loop while stdin is still open", async () => {
  const { server } = fakeServer();
  const stdin = new PassThrough();
  const out: string[] = [];
  const ac = new AbortController();
  const done = serveStdio(server, KEY, stdin, (l) => out.push(l), ac.signal);
  stdin.write(msg({ id: 1, method: "tools/list" }));
  await new Promise((r) => setTimeout(r, 20));
  ac.abort();
  await done;
  assert.equal(out.length, 1);
});

function fakeIo(opts: { env?: Record<string, string>; key?: string; input: string }) {
  const stdin = new PassThrough();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const lookups: string[] = [];
  let closed = false;
  const io: MainIo = {
    stdin,
    stdout: (l) => stdout.push(l),
    stderr: (l) => stderr.push(l),
    config: () => parseEnv(opts.env ?? ENV),
    mcpKey: () => opts.key,
    connect: async () => ({
      client: { query: async (sql: string) => (lookups.push(sql), { rows: [] }) },
      pool: { connect: () => Promise.reject(new Error("no workspace transaction expected")) },
      close: async () => void (closed = true),
    }),
  };
  stdin.end(opts.input);
  return { io, stdout, stderr, lookups, isClosed: () => closed };
}

test("main serves until stdin ends, writes only protocol lines to stdout and closes the pool", async () => {
  const f = fakeIo({ key: `${MCP_KEY_PREFIX}unknown`, input: msg({ id: 1, method: "initialize" }) + msg({ id: 2, method: "tools/call", params: { name: "today" } }) });
  assert.equal(await main(f.io), 0);
  assert.equal(f.stdout.length, 2);
  for (const l of f.stdout) assert.equal(JSON.parse(l).jsonrpc, "2.0");
  assert.deepEqual(JSON.parse(parse(f.stdout)[1].result!.content![0].text), { refused: "auth", message: BAD_KEY_MESSAGE });
  // An unknown key is looked up, then checked against the revoked keys so a revoked one is refused with its reason (task 34).
  assert.equal(f.lookups.length, 2);
  assert.match(f.lookups[0], /resolve_public_token\(\$1::bytea, 'mcp_key'\)/);
  assert.match(f.lookups[1], /^SELECT mcp_key_revoked\(\$1::bytea\) AS revoked$/);
  assert.ok(f.isClosed());
  assert.ok(f.stderr.length >= 1 && f.stderr.every((l) => typeof JSON.parse(l).msg === "string"));
});

test("main without MCP_KEY still answers, refusing each call with the reason, and warns on stderr", async () => {
  const f = fakeIo({ input: msg({ id: 1, method: "tools/call", params: { name: "today" } }) });
  assert.equal(await main(f.io), 0);
  assert.deepEqual(JSON.parse(parse(f.stdout)[0].result!.content![0].text), { refused: "auth", message: NO_KEY_MESSAGE });
  assert.equal(f.lookups.length, 0);
  assert.ok(f.stderr.some((l) => /MCP_KEY is not set/.test(l)));
});

test("main with an invalid environment exits 1, names the variables on stderr and never prints a value", async () => {
  const f = fakeIo({ env: { ...ENV, CONSENT_MASTER_KEY: "", AUTH_SECRET: "short-secret-value" }, key: KEY, input: "" });
  assert.equal(await main(f.io), 1);
  assert.deepEqual(f.stdout, []);
  const text = f.stderr.join("\n");
  assert.match(text, /CONSENT_MASTER_KEY is required/);
  assert.doesNotMatch(text, /short-secret-value/);
  assert.doesNotMatch(text, new RegExp(KEY));
});

test("main stops on SIGTERM and removes its signal listeners", async () => {
  const listeners = new Map<string, () => void>();
  const stdin = new PassThrough();
  const io: MainIo = {
    ...fakeIo({ input: "" }).io,
    stdin,
    signals: { once: (e, l) => listeners.set(e, l), off: (e) => listeners.delete(e) },
  };
  const done = main(io);
  await new Promise((r) => setTimeout(r, 20));
  listeners.get("SIGTERM")?.();
  assert.equal(await done, 0);
  assert.equal(listeners.size, 0);
});
