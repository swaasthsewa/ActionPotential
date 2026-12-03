// MCP_Server Postgres adapters against a recording fake pool (no database): AC-R19.2, AC-R19.4, AC-R19.5, AC-R19.8, AC-R19.9.
// The key lookup runs outside any workspace; each tool call runs on one connection in one transaction with app.workspace_id set
// to the key's workspace; the ports hold read and draft rights only. CR-02 W3-L5 (CR2-R39.1): search_people matches in SQL over
// LISTED_PERSON_SQL with no candidate cap, people_without_basis and today's recent Events read through the same transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpServer, SIMULATED_LABEL } from "../../mcp/server.ts";
import { createPgMcpDeps, draftOnly, lookupOnlyKeys, readOnlyConsent, readOnlyDirectory, READ_ONLY_MESSAGE } from "../../mcp/pg-adapters.ts";
import { MCP_KEY_PREFIX } from "../../src/modules/mcp-key/index.ts";

const KEY = `${MCP_KEY_PREFIX}abcdefghijklmnopqrstuvwxyz012345`;
const WS = "11111111-1111-4111-8111-111111111111";
const ACTIVE = "22222222-2222-4222-8222-222222222222";
const WITHDRAWN = "33333333-3333-4333-8333-333333333333";
const IMPORT = "44444444-4444-4444-8444-444444444444";
type Row = Record<string, unknown>;
type Call = { conn: number | "lookup"; sql: string; params: unknown[] };

function fakePg(opts: { sandbox?: boolean; failOn?: RegExp } = {}) {
  const log: Call[] = [];
  const released: number[] = [];
  const reply = (sql: string): Row[] => {
    if (opts.failOn?.test(sql)) throw new Error("boom");
    if (sql.includes("resolve_public_token")) return [{ workspace_id: WS }];
    if (sql.includes("FROM workspaces")) return [{ clock_offset_days: 0, stall_window_days: 45, sandbox: opts.sandbox ?? false, name: "Test Co", signing_key_id: "k1" }];
    // search_people: the database matched already and says which fields matched.
    if (sql.includes("strpos(")) {
      return [
        { id: ACTIVE, status: "active", display_name: "Asha Test", org: "Example Books", events: ["Test Expo"], tags: ["hot"], m_name: false, m_org: false, m_event: true, m_tag: false },
        { id: WITHDRAWN, status: "withdrawn", display_name: "Asha Withdrawn", org: "Example Books", events: ["Test Expo"], tags: ["warm"], m_name: false, m_org: false, m_event: true, m_tag: false },
      ];
    }
    if (sql.includes("has_receipt")) {
      return [
        { id: ACTIVE, display_name: "Asha Test", org: null, events: [], has_receipt: false, total: "3" },
        { id: WITHDRAWN, display_name: "Ravi Test", org: "Example Books", events: ["Test Expo"], has_receipt: true, total: "3" },
      ];
    }
    if (sql.includes("SELECT e.id, e.name, e.starts_on")) return [{ id: IMPORT, name: "Test Expo", starts_on: new Date("2026-11-28T00:00:00Z"), ends_on: "2026-11-30" }];
    if (sql.includes("FROM people p WHERE p.id = $1::uuid")) return [{ id: ACTIVE, status: "active", phone: null, email: "asha@example.test" }];
    if (sql.includes("FROM imports")) return [{ id: IMPORT, source: "whatsapp", status: "done", counts: { total: 10, processed: 10 }, errors: [], created_at: new Date("2026-12-01T00:00:00Z") }];
    if (sql.includes("FROM facts f")) return [{ kind: "promise_due", value: "2026-12-10", quote: "I will send it by the 10th" }];
    return [];
  };
  let n = 0;
  const pool = {
    connect: async () => {
      const id = ++n;
      return {
        query: async (sql: string, params: unknown[] = []) => (log.push({ conn: id, sql, params }), { rows: reply(sql), rowCount: 1 }),
        release: () => void released.push(id),
      };
    },
  };
  const lookup = { query: async (sql: string, params: unknown[] = []) => (log.push({ conn: "lookup", sql, params }), { rows: reply(sql) }) };
  const server = createMcpServer(createPgMcpDeps({ lookup, pool, masterKey: "m".repeat(32), appBaseUrl: "http://localhost:3000/", sandboxMode: false }));
  return { server, log, released };
}

test("the key is resolved outside any workspace with resolve_public_token, kind mcp_key (AC-R19.2)", async () => {
  const f = fakePg();
  await f.server.call(KEY, "verify_ledger");
  const first = f.log[0];
  assert.equal(first.conn, "lookup");
  assert.match(first.sql, /^SELECT workspace_id FROM resolve_public_token\(\$1::bytea, 'mcp_key'\)$/);
  assert.ok(Buffer.isBuffer(first.params[0]), "only the hash is sent");
  assert.equal(f.log.filter((c) => c.conn === "lookup").length, 1);
});

test("one tool call is one transaction on one connection with app.workspace_id set to the key's workspace (AC-R19.4)", async () => {
  const f = fakePg();
  const r = await f.server.call(KEY, "today");
  assert.ok(r.ok);
  const tx = f.log.filter((c) => c.conn !== "lookup");
  assert.ok(tx.length > 3);
  assert.deepEqual(new Set(tx.map((c) => c.conn)), new Set([1]));
  assert.equal(tx[0].sql, "BEGIN");
  assert.match(tx[1].sql, /set_config\('app\.workspace_id', \$1, true\)/);
  assert.equal(tx[1].params[0], WS);
  assert.equal(tx.at(-1)!.sql, "COMMIT");
  assert.equal(tx.filter((c) => c.sql === "BEGIN").length, 1, "nested stores join the one transaction");
  assert.deepEqual(f.released, [1]);
  for (const c of tx) assert.doesNotMatch(c.sql, /\$\{/);
});

test("a failing port rolls the call back and releases the connection", async () => {
  const f = fakePg({ failOn: /FROM review_items/ });
  await assert.rejects(f.server.call(KEY, "today"), /boom/);
  const tx = f.log.filter((c) => c.conn !== "lookup").map((c) => c.sql);
  assert.equal(tx.at(-1), "ROLLBACK");
  assert.ok(!tx.includes("COMMIT"));
  assert.deepEqual(f.released, [1]);
});

test("search_people over Postgres rows returns only the status for a withdrawn person (AC-R19.5)", async () => {
  const r = await fakePg().server.call(KEY, "search_people", { query: "test expo" });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.data.hits, [
    { status: "active", personId: ACTIVE, name: "Asha Test", organisation: "Example Books", events: ["Test Expo"], tags: ["hot"], matched: ["event"] },
    { status: "withdrawn" },
  ]);
});

test("search_people matches in SQL over the listed people, with no candidate cap before matching (CR2-R39.1, CR-M01)", async () => {
  const f = fakePg();
  await f.server.call(KEY, "search_people", { query: "  José  Fernández " });
  const q = f.log.find((c) => c.sql.includes("strpos("))!;
  assert.ok(q, "one search statement");
  // LISTED_PERSON_SQL: merged-away and mention-only people are left out, as on the People page.
  assert.match(q.sql, /m\.merged_person_id = p\.id AND m\.status = 'applied'/);
  assert.match(q.sql, /mentionOnly/);
  // The query is folded by the same SQL as the fields, and the limit applies after the match.
  assert.match(q.sql, /normalize\(\$2::text, NFKD\)/);
  assert.match(q.sql, /WHERE s\.q <> '' AND \(m\.m_name OR m\.m_org OR m\.m_event OR m\.m_tag\) ORDER BY s\.created_at DESC, s\.id DESC LIMIT \$3$/);
  assert.deepEqual(q.params, [WS, "  José  Fernández ", 50]);
  assert.doesNotMatch(q.sql, /LIMIT 2000|\$2::int/);
});

test("people_without_basis and today's recent Events run in the call's transaction and only read (CR2-R39.1, CR-M02)", async () => {
  const f = fakePg();
  const nb = await f.server.call(KEY, "people_without_basis");
  assert.ok(nb.ok);
  if (!nb.ok) return;
  assert.equal(nb.data.total, 3);
  assert.equal(nb.data.shown, 2);
  assert.deepEqual(nb.data.people, [
    { personId: ACTIVE, name: "Asha Test", organisation: null, events: [], reason: "no_record" },
    { personId: WITHDRAWN, name: "Ravi Test", organisation: "Example Books", events: ["Test Expo"], reason: "none_in_force" },
  ]);
  assert.match(String(nb.data.sentence), /^3 people have no consent in force.*The 2 newest are listed\.$/);
  const list = f.log.find((c) => c.sql.includes("has_receipt"))!;
  assert.match(list.sql, /p\.status = 'active'/);
  assert.match(list.sql, /AND NOT EXISTS \(SELECT 1 FROM consent_receipts r JOIN consent_events g/);
  assert.match(list.sql, /w\.kind = 'withdrawn'/);
  assert.match(list.sql, /x\.kind = 'erased'/);
  assert.match(list.sql, /NOT p\.minor_flag OR r\.method = 'guardian_link'/);
  const today = await f.server.call(KEY, "today");
  assert.ok(today.ok);
  if (!today.ok) return;
  assert.deepEqual(today.data.recentEvents, [{ eventId: IMPORT, name: "Test Expo", startsOn: "2026-11-28", endsOn: "2026-11-30" }]);
  const ev = f.log.find((c) => c.sql.includes("SELECT e.id, e.name, e.starts_on"))!;
  assert.match(String(ev.params[1]), /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(ev.params.slice(2), [30, 10]);
  for (const c of f.log) assert.doesNotMatch(c.sql, /^\s*(INSERT|UPDATE|DELETE)\b/i, c.sql);
  const tx = f.log.filter((c) => c.conn !== "lookup");
  assert.equal(new Set(tx.map((c) => c.conn)).size, 2, "one connection per call");
});

test("import_status labels findings Simulated only in a sandbox workspace (AC-R19.9)", async () => {
  for (const sandbox of [false, true]) {
    const r = await fakePg({ sandbox }).server.call(KEY, "import_status");
    assert.ok(r.ok);
    if (!r.ok) continue;
    const imp = r.data.import as Record<string, unknown>;
    assert.equal(imp.importId, IMPORT);
    assert.equal(imp.processed, 10);
    assert.deepEqual(imp.findings, ['promise_due: 2026-12-10 (quote: "I will send it by the 10th")']);
    assert.equal(imp.label, sandbox ? SIMULATED_LABEL : undefined);
  }
});

test("no statement of a read tool writes, and the facts read skips people who are not active", async () => {
  const f = fakePg();
  for (const [tool, args] of [["today", {}], ["search_people", { query: "a" }], ["people_without_basis", {}], ["import_status", {}], ["revival_candidates", {}], ["verify_ledger", {}], ["explain_consent", { personId: ACTIVE }], ["get_timeline", { personId: ACTIVE }]] as const) {
    await f.server.call(KEY, tool, args);
  }
  for (const c of f.log) assert.doesNotMatch(c.sql, /^\s*(INSERT|UPDATE|DELETE)\b/i, c.sql);
  const facts = f.log.find((c) => c.sql.includes("FROM facts f"))!;
  assert.match(facts.sql, /p\.status = 'active'/);
});

test("draft_follow_up for a person with no receipt answers blocked with the gate's reason and stores nothing (AC-R19.7)", async () => {
  const f = fakePg();
  // The fake has no receipts; the person directory finds a person because the people query returns rows.
  const r = await f.server.call(KEY, "draft_follow_up", { personId: ACTIVE, channel: "email", body: "Hello" });
  assert.ok(r.ok);
  if (!r.ok) return;
  const d = r.data.draft as Record<string, unknown>;
  assert.equal(d.status, "blocked");
  assert.equal(d.id, "");
  assert.match(String(d.blockedReason), /^no consent receipt for this purpose\. No draft was saved/);
  assert.ok(!f.log.some((c) => /^\s*INSERT/i.test(c.sql)), "no draft row and no receipt token");
});

test("the ports hold read and draft rights only (AC-R19.2, AC-R19.8)", async () => {
  const no = (p: Promise<unknown>) => assert.rejects(p, new RegExp(READ_ONLY_MESSAGE));
  const keys = lookupOnlyKeys({ resolve: async () => null, replace: async () => ({ replaced: false }) });
  await no(keys.replace(WS, "x", Buffer.alloc(32)));
  const consent = readOnlyConsent({ withLock: async () => 1 as never, allEvents: async () => [], allReceipts: async () => [], receiptsForPerson: async () => [], eventsForReceipts: async () => [], isMinor: async () => false });
  await no(consent.withLock(WS, async () => 1));
  const dir = readOnlyDirectory({ get: async () => null, setStatus: async () => undefined });
  await no(dir.setStatus(WS, ACTIVE, "withdrawn", { actor: "mcp", ctx: { workspaceId: WS, clockOffsetDays: 0 } }));
  let created = 0;
  const drafts = draftOnly({ create: async () => (created++, {}) as never, approve: async () => ({}) as never, handOver: async () => ({}) as never, edit: async () => ({}) as never, skip: async () => ({}) as never });
  const ctx = { workspaceId: WS, clockOffsetDays: 0 };
  await drafts.create({ personId: ACTIVE, purpose: "follow_up", channel: "email", body: "Hi" }, ctx);
  assert.equal(created, 1);
  await no(drafts.approve("d", "m", ctx));
  await no(drafts.handOver("d", ctx));
  await no(drafts.edit("d", { body: "x" }, ctx));
  await no(drafts.skip("d", ctx));
});
