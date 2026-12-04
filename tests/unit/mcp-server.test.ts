// MCP_Server (task 26.2): AC-R19.1 to AC-R19.9; CR-02 W3-L5 (CR2-R39.1): the people finder port, people_without_basis, today's
// recent Events and the hardened JSON-RPC framing. Ports are in-memory; the consent chain and drafts use the real services.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpServer, noBasisSentence, TOOL_NAMES, APP_CLICK_REFUSAL, BAD_KEY_MESSAGE, NO_KEY_MESSAGE, NO_BASIS_LIMIT, RECENT_EVENT_DAYS, RECENT_EVENT_LIMIT, SIMULATED_LABEL, type McpScope, type NoBasisPerson, type RevivalCandidate } from "../../mcp/server.ts";
import { searchPeople, type SearchablePerson } from "../../src/modules/people/search.ts";
import { handleRpc, toolList } from "../../mcp/rpc.ts";
import { MCP_KEY_PREFIX, type McpKeyStore } from "../../src/modules/mcp-key/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { buildDrafts, EMAIL_ADDR } from "./drafts-fakes.ts";
import { CTX, PERSON, WS, WS2 } from "./consent-fakes.ts";

const KEY = `${MCP_KEY_PREFIX}abcdefghijklmnopqrstuvwxyz012345`;
const OTHER = "55555555-5555-4555-8555-555555555555";

function setup(opts: { sandbox?: boolean; status?: "active" | "withdrawn" | "erased"; candidates?: RevivalCandidate[]; noBasis?: NoBasisPerson[]; clockOffsetDays?: number } = {}) {
  const b = buildDrafts({ people: [{ id: PERSON, status: opts.status ?? "active", phoneE164: null, email: EMAIL_ADDR }] });
  const keys: McpKeyStore = {
    replace: async () => ({ replaced: false }),
    resolve: async (h) => (h.equals(hashToken(KEY)) ? { workspaceId: WS } : null),
  };
  const scopes: string[] = [];
  const eventCalls: unknown[][] = [];
  const noBasisCalls: number[] = [];
  const listed: SearchablePerson[] = [
    { personId: PERSON, status: opts.status ?? "active", name: "Priya Nair", organisation: "Nair Books", events: ["Expo"], tags: ["hot"] },
    { personId: OTHER, status: "withdrawn", name: "Priyanka Rao", organisation: null, events: [], tags: [] },
  ];
  const scope: McpScope = {
    ctx: { ...CTX, clockOffsetDays: opts.clockOffsetDays ?? CTX.clockOffsetDays },
    sandbox: opts.sandbox ?? false,
    today: { reviewsWaiting: async () => 2, draftsWaiting: async () => 1, people: async () => [], revivalCandidates: async () => 0 },
    events: {
      recent: async (...args) => {
        eventCalls.push(args);
        return [{ eventId: "e1", name: "Expo", startsOn: "2026-11-28", endsOn: "2026-11-30" }];
      },
    },
    // The in-memory finder applies the shared matching rule; the Postgres finder does the same in SQL (mcp/pg-adapters.ts).
    people: { search: (ws, q) => searchPeople({ people: async () => listed }, ws, q) },
    noBasis: {
      list: async (_ws, limit) => {
        noBasisCalls.push(limit);
        const all = opts.noBasis ?? [];
        return { total: all.length, people: all.slice(0, limit) };
      },
    },
    directory: b.people,
    timeline: { entries: async () => [{ at: "2026-11-30T10:00:00.000Z", source: "capture", summary: "Met at the expo", evidence: "card:1" }] },
    imports: { status: async (_w, id) => (id === "none" ? null : { importId: id ?? "imp1", source: "whatsapp", state: "done", processed: 600, total: 600, findings: ["4 people"], simulated: true }) },
    consent: b.store,
    revival: { candidates: async () => opts.candidates ?? [{ personId: PERSON, name: "Priya Nair", score: 40, reason: "Went quiet after the price", evidence: "msg:9", simulated: true }, { personId: OTHER, name: "Ravi", score: 82, reason: "Timing", evidence: null }] },
    drafts: b.drafts,
    verifier: b.verifier,
  };
  const server = createMcpServer({
    keys,
    scope: async (ws, fn) => {
      scopes.push(ws);
      return fn(scope);
    },
  });
  return { b, server, scopes, eventCalls, noBasisCalls };
}
const grant = (b: ReturnType<typeof setup>["b"]) => b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { email: EMAIL_ADDR }, ticks: [{ purpose: "follow_up", channel: "email" }] }, CTX);

test("a missing, unknown or replaced key is refused with a reason and reaches no data (AC-R19.3)", async () => {
  const { server, scopes } = setup();
  for (const [key, msg] of [[undefined, NO_KEY_MESSAGE], ["", NO_KEY_MESSAGE], [`${MCP_KEY_PREFIX}wrong`, BAD_KEY_MESSAGE], ["not-a-key", BAD_KEY_MESSAGE]] as const) {
    const r = await server.call(key, "today");
    assert.deepEqual(r, { ok: false, kind: "auth", message: msg });
  }
  assert.deepEqual(scopes, []);
});

test("a valid key runs the tool in that key's workspace scope (AC-R19.2, AC-R19.4)", async () => {
  const { server, scopes } = setup();
  await server.call(KEY, "today");
  assert.deepEqual(scopes, [WS]);
  assert.notEqual(WS, WS2);
});

test("every tool of the table exists, people_without_basis included (CR2-R39.1)", () => {
  assert.deepEqual([...TOOL_NAMES], ["today", "search_people", "people_without_basis", "get_timeline", "import_status", "explain_consent", "revival_candidates", "draft_follow_up", "verify_ledger"]);
  assert.equal(toolList().length, 9);
  const t = toolList().find((x) => x.name === "people_without_basis")!;
  assert.deepEqual(t.inputSchema, { type: "object", properties: {}, required: [], additionalProperties: false });
  assert.match(t.description, /Reads only/);
});

test("today returns the counts and the sentence", async () => {
  const r = await setup().server.call(KEY, "today");
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.data.reviewsWaiting, 2);
    assert.equal(r.data.draftsWaiting, 1);
    assert.match(String(r.data.sentence), /2 items are waiting for your review/);
  }
});

test("today lists the recent and coming Events with their dates, read on the workspace's own date (CR2-R39.1, CR-M02)", async () => {
  const { server, eventCalls } = setup({ clockOffsetDays: 3 });
  const r = await server.call(KEY, "today");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.data.recentEvents, [{ eventId: "e1", name: "Expo", startsOn: "2026-11-28", endsOn: "2026-11-30" }]);
  assert.equal(eventCalls.length, 1);
  const [ws, today, days, limit] = eventCalls[0] as [string, string, number, number];
  assert.equal(ws, WS);
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(days, RECENT_EVENT_DAYS);
  assert.equal(limit, RECENT_EVENT_LIMIT);
  // The demo clock offset moves the date the Events are read for.
  const plain = setup();
  await plain.server.call(KEY, "today");
  const shifted = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${(plain.eventCalls[0] as string[])[1]}T00:00:00Z`);
  assert.equal(shifted, 3 * 86_400_000);
});

test("people_without_basis lists who cannot be contacted with a plain sentence, and changes nothing (CR2-R39.1, CR-M02)", async () => {
  const people: NoBasisPerson[] = [
    { personId: PERSON, name: "Priya Nair", organisation: "Nair Books", events: [], reason: "no_record" },
    { personId: OTHER, name: "Kabir Mehta", organisation: null, events: ["Expo"], reason: "none_in_force" },
  ];
  const { b, server, noBasisCalls } = setup({ noBasis: people });
  const before = JSON.stringify([await b.store.allReceipts(WS), await b.store.allEvents(WS)]);
  const r = await server.call(KEY, "people_without_basis");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.data.total, 2);
  assert.equal(r.data.shown, 2);
  assert.deepEqual(r.data.people, people);
  assert.equal(r.data.sentence, "2 people have no consent in force, so no message can be drafted for them. Record their consent in the App first.");
  assert.deepEqual(noBasisCalls, [NO_BASIS_LIMIT]);
  assert.equal(JSON.stringify([await b.store.allReceipts(WS), await b.store.allEvents(WS)]), before);
  assert.deepEqual(b.sent, []);
  const none = await setup().server.call(KEY, "people_without_basis");
  assert.ok(none.ok && none.data.total === 0 && /Every listed person has consent in force/.test(String(none.data.sentence)));
});

test("noBasisSentence counts one person, many people and a capped list in plain words", () => {
  assert.equal(noBasisSentence(1, 1), "1 person has no consent in force, so no message can be drafted for them. Record their consent in the App first.");
  assert.match(noBasisSentence(250, 100), /^250 people have no consent in force.*The 100 newest are listed\.$/);
  assert.doesNotMatch(noBasisSentence(3, 3), /!/);
});

test("search_people returns only the status for a withdrawn person (AC-R19.5)", async () => {
  const r = await setup().server.call(KEY, "search_people", { query: "priya" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const hits = r.data.hits as Array<Record<string, unknown>>;
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[1], { status: "withdrawn" });
  assert.equal(hits[0]!.name, "Priya Nair");
  assert.ok(!JSON.stringify(hits[1]).includes("Rao"));
});

test("search_people rejects a missing or oversized query", async () => {
  const { server } = setup();
  for (const args of [undefined, {}, { query: "  " }, { query: 5 }, { query: "x".repeat(201) }]) {
    const r = await server.call(KEY, "search_people", args);
    assert.ok(!r.ok && r.kind === "bad_request");
  }
});

test("get_timeline returns entries with evidence, only the status for a withdrawn person, and rejects bad ids", async () => {
  const ok = await setup().server.call(KEY, "get_timeline", { personId: PERSON });
  assert.ok(ok.ok);
  if (ok.ok) assert.equal((ok.data.entries as Array<{ evidence: string }>)[0]!.evidence, "card:1");
  const w = await setup({ status: "withdrawn" }).server.call(KEY, "get_timeline", { personId: PERSON });
  assert.deepEqual(w, { ok: true, tool: "get_timeline", data: { status: "withdrawn" } });
  const { server } = setup();
  assert.ok(!(await server.call(KEY, "get_timeline", { personId: "nope" })).ok);
  assert.ok(!(await server.call(KEY, "get_timeline", { personId: OTHER })).ok);
});

test("import_status gives progress and findings, and says when there is no import", async () => {
  const { server } = setup();
  const r = await server.call(KEY, "import_status", { importId: "imp7" });
  assert.ok(r.ok);
  if (r.ok) assert.equal((r.data.import as { processed: number }).processed, 600);
  const none = await server.call(KEY, "import_status", { importId: "none" });
  assert.ok(!none.ok && none.kind === "bad_request");
  assert.ok(!(await server.call(KEY, "import_status", { importId: 3 })).ok);
});

test("explain_consent describes basis, receipt and history in words and changes nothing (AC-R19.6)", async () => {
  const { b, server } = setup();
  await grant(b);
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  const before = JSON.stringify([await b.store.allReceipts(WS), await b.store.allEvents(WS)]);
  const r = await server.call(KEY, "explain_consent", { personId: PERSON });
  assert.ok(r.ok);
  if (r.ok) {
    assert.match(String(r.data.explanation), /they gave consent/);
    assert.match(String(r.data.explanation), /on their own phone/);
    assert.ok((r.data.receipts as unknown[]).length >= 1);
    assert.ok(!JSON.stringify(r.data).includes(EMAIL_ADDR));
  }
  assert.equal(JSON.stringify([await b.store.allReceipts(WS), await b.store.allEvents(WS)]), before);
});

test("explain_consent says so when there is no record, and for an erased person", async () => {
  const none = await setup().server.call(KEY, "explain_consent", { personId: PERSON });
  assert.ok(none.ok && /no consent record/.test(String(none.data.explanation)));
  const gone = await setup({ status: "erased" }).server.call(KEY, "explain_consent", { personId: PERSON });
  assert.ok(gone.ok && gone.data.status === "erased");
});

test("revival_candidates are ranked by score with the stall reason (AC-R19.1)", async () => {
  const r = await setup().server.call(KEY, "revival_candidates");
  assert.ok(r.ok);
  if (r.ok) {
    const c = r.data.candidates as Array<{ name: string; reason: string; label?: string }>;
    assert.deepEqual(c.map((x) => x.name), ["Ravi", "Priya Nair"]);
    assert.equal(c[1]!.reason, "Went quiet after the price");
    assert.equal(c[1]!.label, undefined);
  }
});

test("Simulator values are labelled Simulated in Sandbox_Mode only (AC-R19.9)", async () => {
  const sb = setup({ sandbox: true });
  const c = await sb.server.call(KEY, "revival_candidates");
  assert.ok(c.ok);
  if (c.ok) {
    const list = c.data.candidates as Array<{ name: string; label?: string }>;
    assert.equal(list.find((x) => x.name === "Priya Nair")!.label, SIMULATED_LABEL);
    assert.equal(list.find((x) => x.name === "Ravi")!.label, undefined);
  }
  const i = await sb.server.call(KEY, "import_status");
  assert.ok(i.ok && (i.data.import as { label?: string }).label === SIMULATED_LABEL);
  const live = await setup({ sandbox: false }).server.call(KEY, "import_status");
  assert.ok(live.ok && (live.data.import as { label?: string }).label === undefined);
});

test("draft_follow_up creates a waiting draft when the gate allows (AC-R19.7)", async () => {
  const { b, server } = setup();
  await grant(b);
  const r = await server.call(KEY, "draft_follow_up", { personId: PERSON, channel: "email", body: "Hi Priya, thanks for visiting.", subject: "Thanks" });
  assert.ok(r.ok);
  if (r.ok) assert.equal((r.data.draft as { status: string }).status, "waiting");
  assert.equal(b.gateCalls.length, 1);
  assert.deepEqual(b.sent, []);
});

test("draft_follow_up is blocked with the reason without a basis, and after a withdrawal (AC-R19.7)", async () => {
  const { b, server } = setup();
  const none = await server.call(KEY, "draft_follow_up", { personId: PERSON, channel: "email", body: "Hello" });
  assert.ok(none.ok);
  if (none.ok) {
    const d = none.data.draft as { status: string; blockedReason: string };
    assert.equal(d.status, "blocked");
    assert.ok(d.blockedReason.length > 0);
  }
  await grant(b);
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  const w = await server.call(KEY, "draft_follow_up", { personId: PERSON, channel: "email", body: "Hello again" });
  assert.ok(w.ok && (w.data.draft as { status: string }).status === "blocked");
});

test("draft_follow_up validates its arguments", async () => {
  const { server } = setup();
  const cases = [{}, { personId: PERSON }, { personId: PERSON, channel: "sms", body: "x" }, { personId: PERSON, channel: "email", body: " " }, { personId: PERSON, channel: "email", body: "x", purpose: "spam" }, { personId: "bad", channel: "email", body: "x" }];
  for (const args of cases) assert.ok(!(await server.call(KEY, "draft_follow_up", args)).ok);
});

test("verify_ledger reports an intact chain", async () => {
  const { b, server } = setup();
  await grant(b);
  const r = await server.call(KEY, "verify_ledger");
  assert.ok(r.ok && r.data.ok === true);
});

test("verify_ledger names the first break of a stored chain", async () => {
  const { b, server } = setup();
  await grant(b);
  b.events.get(WS)![0]!.hash = "00".repeat(32);
  const r = await server.call(KEY, "verify_ledger");
  assert.ok(r.ok && r.data.ok === false && r.data.firstBreakSeq === 1);
});

test("approve, hand over, send, withdraw and delete are refused as a click in the App (AC-R19.8)", async () => {
  const { b, server } = setup();
  for (const tool of ["approve_draft", "hand_over_draft", "handOver", "send_message", "send", "withdraw_person", "withdraw_on_behalf", "delete_person", "erase_person", "approve"]) {
    const r = await server.call(KEY, tool, { draftId: "x", personId: PERSON });
    assert.deepEqual(r, { ok: false, kind: "refused", message: APP_CLICK_REFUSAL });
  }
  assert.match(APP_CLICK_REFUSAL, /click in the App/);
  assert.deepEqual(b.sent, []);
  assert.equal((await b.store.allEvents(WS)).length, 0);
});

test("an unknown tool is named as unknown and lists the tools; an unauthenticated write attempt hits auth first", async () => {
  const { server } = setup();
  const r = await server.call(KEY, "frobnicate");
  assert.ok(!r.ok && r.kind === "unknown_tool" && r.message.includes("verify_ledger"));
  assert.deepEqual(await server.call(undefined, "approve_draft"), { ok: false, kind: "auth", message: NO_KEY_MESSAGE });
});

test("the JSON-RPC adapter lists tools, calls them with the process key, and reports refusals as errors", async () => {
  const { server } = setup();
  const send = async (m: object, key: string | null = KEY) => JSON.parse((await handleRpc(server, key, JSON.stringify(m)))!);
  const init = await send({ jsonrpc: "2.0", id: 1, method: "initialize" });
  assert.equal(init.result.serverInfo.name, "action-potential");
  assert.equal((await send({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools.length, 9);
  const call = await send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "today", arguments: {} } });
  assert.equal(call.result.isError, false);
  const refused = await send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "send_message" } });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /click in the App/);
  const noKey = await send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "today" } }, null);
  assert.equal(noKey.result.isError, true);
  assert.equal(await handleRpc(server, KEY, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })), null);
  assert.equal(JSON.parse((await handleRpc(server, KEY, "{bad"))!).error.code, -32700);
  assert.equal((await send({ jsonrpc: "2.0", id: 6, method: "nope" })).error.code, -32601);
});

test("the JSON-RPC adapter answers -32603 when the server throws, and the schema lists the purpose enum", async () => {
  const boom = { call: async () => { throw new Error("db down"); } } as unknown as Parameters<typeof handleRpc>[0];
  const out = JSON.parse((await handleRpc(boom, KEY, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "today" } })))!);
  assert.equal(out.error.code, -32603);
  assert.ok(!JSON.stringify(out).includes("db down"));
  const draft = toolList().find((t) => t.name === "draft_follow_up")!;
  // any: Test reads an untyped JSON-RPC reply, shape checked by the asserts below.
  assert.ok(Array.isArray((draft.inputSchema.properties as any).purpose.enum));
});

test("the JSON-RPC framing refuses malformed messages before any tool runs (CR2-R39.1, CR-M01)", async () => {
  const { server, scopes } = setup();
  const raw = async (line: string) => JSON.parse((await handleRpc(server, KEY, line))!) as { id: unknown; error?: { code: number }; result?: unknown };
  // Not an object, a batch, the wrong version, no method, an id that cannot be echoed, params that are not an object.
  for (const [line, id] of [
    ["5", null],
    ["null", null],
    ['"tools/list"', null],
    [JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]), null],
    [JSON.stringify({ id: 1, method: "tools/list" }), 1],
    [JSON.stringify({ jsonrpc: "1.0", id: 2, method: "tools/list" }), 2],
    [JSON.stringify({ jsonrpc: "2.0", id: 3 }), 3],
    [JSON.stringify({ jsonrpc: "2.0", id: 4, method: "" }), 4],
    [JSON.stringify({ jsonrpc: "2.0", id: { x: 1 }, method: "tools/list" }), null],
    [JSON.stringify({ jsonrpc: "2.0", id: true, method: "tools/list" }), null],
    [JSON.stringify({ jsonrpc: "2.0", id: "x".repeat(201), method: "tools/list" }), null],
    [JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: ["today"] }), 5],
    [JSON.stringify({ jsonrpc: "2.0", id: 6, method: "tools/call", params: "today" }), 6],
  ] as const) {
    const r = await raw(line);
    assert.equal(r.error?.code, -32600, line);
    assert.equal(r.id, id, line);
  }
  // tools/call needs a tool name and object arguments.
  for (const params of [{}, { name: 5 }, { name: "" }, { name: "x".repeat(65) }, { name: "today", arguments: [1] }, { name: "today", arguments: "a" }, { name: "today", arguments: null }]) {
    const r = await raw(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params }));
    assert.equal(r.error?.code, -32602, JSON.stringify(params));
  }
  assert.deepEqual(scopes, [], "no malformed message reached a workspace");
  // A well-formed message still works, with a string, number or null id echoed back.
  for (const id of ["a", 0, null]) assert.equal((await raw(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" }))).id, id);
  // A notification gets no reply whatever its method.
  assert.equal(await handleRpc(server, KEY, JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name: "today" } })), null);
  assert.deepEqual(scopes, []);
});
