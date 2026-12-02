// Postgres adapters against a recording fake client (no database). AC-R11.2a, AC-R12.4a, AC-R12.4b, AC-R8.3, AC-R10.1, AC-R25.1, AC-R26.1a,
// CR1-R3.1, CR1-R3.2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import type { Draft } from "../../src/modules/drafts/index.ts";
import { createPgIdentityStore, createPgPersonDirectory, identityUuid } from "../../src/modules/identity/pg-store.ts";
import { createPgOpportunityStore } from "../../src/modules/revival/pg-store.ts";
import { createPgTx } from "../../src/platform/tenancy/pg-tx.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const PID = "22222222-2222-4222-8222-222222222222";
type Call = { sql: string; params: unknown[] };

function fake(reply: (sql: string, params: unknown[]) => unknown = () => ({ rows: [], rowCount: 0 })) {
  const log: Call[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      return reply(sql, params);
    },
  };
  return { client, log };
}
const body = (log: Call[]): Call[] => log.filter((c) => !/^(BEGIN|COMMIT|ROLLBACK)$/.test(c.sql) && !c.sql.includes("set_config"));

const draft: Draft = {
  id: "33333333-3333-4333-8333-333333333333", workspaceId: WS, personId: PID, channel: "email", purpose: "follow_up",
  body: "Hi", subject: "Re: hello", evidenceRefs: ["e1"], status: "blocked", blockedReason: "Withdrawn", approvedBy: null, handedOverAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  simulated: false,
};
const CTX = { workspaceId: WS, clockOffsetDays: 0 };
const BLOCK = { actor: "person:test", ctx: CTX, action: "draft.block" as const };
const CREATE = { actor: "member-1", ctx: CTX, action: "draft.create" as const };
const BY = { actor: "person:test", ctx: CTX };

test("saveIf is a conditional UPDATE on status and rowCount decides", async () => {
  const hit = fake(() => ({ rowCount: 1, rows: [] }));
  assert.equal(await createPgDraftStore(hit.client).saveIf(draft, "waiting", BLOCK), true);
  const c = body(hit.log)[0];
  assert.match(c.sql, /^UPDATE drafts SET .* WHERE id = \$1::uuid AND workspace_id = \$2::uuid AND status = \$9$/);
  assert.equal(c.params[8], "waiting");
  assert.equal(c.params[0], draft.id);
  const audit = body(hit.log).filter((x) => x.sql.startsWith("INSERT INTO audit_log"));
  assert.equal(audit.length, 1, "a write that lands records one audit row");
  assert.deepEqual([audit[0].params[2], audit[0].params[3], audit[0].params[4], audit[0].params[5]], ["person:test", "draft.block", "draft", draft.id]);
  const miss = fake(() => ({ rowCount: 0, rows: [] }));
  assert.equal(await createPgDraftStore(miss.client).saveIf(draft, "waiting", BLOCK), false);
  assert.deepEqual(miss.log.map((x) => x.sql).filter((s) => s === "COMMIT" || s === "ROLLBACK"), ["COMMIT"]);
  assert.ok(!miss.log.some((x) => x.sql.includes("audit_log")), "a lost race records nothing");
});

test("draft store round trips the subject through evidence_refs and sets the workspace", async () => {
  const { client, log } = fake(() => ({ rows: [{ id: draft.id, workspace_id: WS, person_id: PID, channel: "email", purpose: "follow_up", body: "Hi",
    evidence_refs: { refs: ["e1"], subject: "Re: hello" }, status: "blocked", blocked_reason: "Withdrawn", approved_by: null, handed_over_at: null, created_at: new Date("2026-12-01T00:00:00Z") }] }));
  const store = createPgDraftStore(client);
  const d = await store.get(WS, draft.id);
  assert.deepEqual(d, draft);
  await store.insert(draft, CREATE);
  const ins = body(log).find((c) => c.sql.startsWith("INSERT INTO drafts"))!;
  assert.equal(ins.params[7], JSON.stringify({ refs: ["e1"], subject: "Re: hello" }));
  assert.ok(log.some((c) => c.sql.includes("set_config") && c.params[0] === WS));
});

test("every adapter statement is parameterised and appends only to append-only tables", async () => {
  const { client, log } = fake(() => ({ rows: [], rowCount: 1 }));
  await createPgDraftStore(client).insert(draft, CREATE);
  await createPgDraftStore(client).forPerson(WS, PID);
  await createPgPersonDirectory(client).get(WS, PID);
  await createPgPersonDirectory(client).setStatus(WS, PID, "withdrawn", BY);
  await createPgOpportunityStore(client).listOpen(WS);
  await createPgIdentityStore(client).save(WS, { people: [{ id: "p_a", name: "A", organisation: null, emails: ["a@x.in"], phones: ["+919876543210"], facts: [], sourceItemIds: ["a"] }], merges: [], proposals: [] });
  for (const c of body(log)) {
    assert.doesNotMatch(c.sql, /\b(consent_receipts|consent_events|ledger_checkpoints)\b/);
    // audit_log is only ever appended to: the draft insert and the status change each add one row (CR1-R3).
    if (/\baudit_log\b/.test(c.sql)) assert.match(c.sql, /^INSERT INTO audit_log /);
    assert.doesNotMatch(c.sql, /\$\{|'\s*\+/);
  }
  assert.equal(body(log).filter((c) => c.sql.startsWith("INSERT INTO audit_log")).length, 2);
});

test("person directory reads contact details and setStatus throws for an unknown person", async () => {
  const dir = createPgPersonDirectory(fake(() => ({ rows: [{ id: PID, status: "active", phone: "+919876543210", email: null }] })).client);
  assert.deepEqual(await dir.get(WS, PID), { id: PID, status: "active", phoneE164: "+919876543210", email: null });
  const none = createPgPersonDirectory(fake(() => ({ rows: [], rowCount: 0 })).client);
  assert.equal(await none.get(WS, PID), null);
  await assert.rejects(none.setStatus(WS, PID, "withdrawn", BY), /person not found/);
});

test("identity store maps ids to stable uuids, keeps merges, and prunes stale ones", async () => {
  assert.equal(identityUuid(WS, "p_a"), identityUuid(WS, "p_a"));
  assert.notEqual(identityUuid(WS, "p_a"), identityUuid("44444444-4444-4444-8444-444444444444", "p_a"));
  assert.match(identityUuid(WS, "p_a"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(identityUuid(WS, PID), PID);
  const p = (id: string) => ({ id, name: id, organisation: null, emails: [], phones: [], facts: [], sourceItemIds: [id] });
  const merge = { id: "merge_p_b", seq: 1, survivorId: "p_a", mergedId: "p_b", rule: "shared_email" as const, value: "a@x.in", status: "applied" as const, at: "2026-12-01T00:00:00.000Z", snapshot: { survivor: p("p_a"), merged: p("p_b") } };
  const { client, log } = fake();
  await createPgIdentityStore(client).save(WS, { people: [p("p_a")], merges: [merge], proposals: [] });
  const calls = body(log);
  const peopleIds = calls.filter((c) => c.sql.startsWith("INSERT INTO people")).map((c) => c.params[0]);
  assert.deepEqual(peopleIds, [identityUuid(WS, "p_a"), identityUuid(WS, "p_b")]);
  const m = calls.find((c) => c.sql.startsWith("INSERT INTO merges"))!;
  assert.deepEqual(m.params.slice(2, 4), [identityUuid(WS, "p_a"), identityUuid(WS, "p_b")]);
  assert.match(calls.at(-1)!.sql, /^DELETE FROM merges .* NOT \(id = ANY\(\$2::uuid\[\]\)\)/);
  assert.deepEqual(calls.at(-1)!.params, [WS, [identityUuid(WS, "merge_p_b")]]);
});

test("identity store load rebuilds state from facts and merges", async () => {
  const person = { id: "p_a", name: "A", organisation: null, emails: [], phones: [], facts: [], sourceItemIds: ["a"] };
  const { client } = fake((sql) => {
    if (sql.includes("FROM facts")) return { rows: [{ value: person }] };
    if (sql.includes("FROM merges")) return { rows: [{ snapshot: JSON.stringify({ id: "merge_p_b", seq: 1 }) }] };
    return { rows: [] };
  });
  const s = await createPgIdentityStore(client).load(WS);
  assert.equal(s.people[0].id, "p_a");
  assert.equal(s.merges[0].id, "merge_p_b");
});

test("opportunity store converts paise to rupees and updates by id", async () => {
  const { client, log } = fake((sql) =>
    sql.startsWith("SELECT")
      ? { rows: [{ id: "o1", person_id: PID, stage: "quoted", last_activity_at: new Date("2026-10-01T00:00:00Z"), value_minor: "1250000", stall_reason: null, revival_score: "72.500" }] }
      : { rowCount: 0, rows: [] },
  );
  const store = createPgOpportunityStore(client);
  const [o] = await store.listOpen(WS);
  assert.deepEqual(o, { id: "o1", personId: PID, stage: "quoted", lastActivityAt: "2026-10-01T00:00:00.000Z", valueQuoted: 12500, stallReason: null, stallReasonSimulated: false, revivalScore: 72.5 });
  assert.deepEqual(body(log)[0].params, [WS, ["new", "contacted", "quoted", "negotiating"]]);
  await assert.rejects(store.saveAssessment(WS, "o1", { stallReason: "budget", revivalScore: 50 }), /opportunity not found/);
});

function fakePool() {
  const log: string[] = [];
  let released = 0;
  const pool = {
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        log.push(params.length ? `${sql} ${JSON.stringify(params)}` : sql);
        return { rows: [], rowCount: 1 };
      },
      release: () => void released++,
    }),
  };
  return { pool, log, released: () => released };
}

test("TxRunner binds one transaction to the call chain and stores join it", async () => {
  const { pool, log, released } = fakePool();
  const { runner, client } = createPgTx(pool);
  const drafts = createPgDraftStore(client);
  await runner.run(WS, async () => {
    await drafts.saveIf(draft, "waiting", BLOCK);
    await drafts.get(WS, draft.id);
  });
  assert.equal(log.filter((s) => s === "BEGIN").length, 1);
  assert.equal(log.filter((s) => s === "COMMIT").length, 1);
  assert.equal(log.filter((s) => s.startsWith("UPDATE drafts")).length, 1);
  assert.equal(log.at(-1), "COMMIT");
  assert.equal(released(), 1);
});

test("TxRunner rolls back every write when the function throws, and releases the connection", async () => {
  const { pool, log, released } = fakePool();
  const { runner, client } = createPgTx(pool);
  await assert.rejects(
    runner.run(WS, async () => {
      await createPgDraftStore(client).saveIf(draft, "waiting", BLOCK);
      throw new Error("kept changing");
    }),
    /kept changing/,
  );
  assert.equal(log.at(-1), "ROLLBACK");
  assert.ok(!log.includes("COMMIT"));
  assert.equal(released(), 1);
});

test("a store used outside run opens its own short transaction, and chains do not share connections", async () => {
  const { pool, log } = fakePool();
  const { runner, client } = createPgTx(pool);
  await createPgDraftStore(client).saveIf(draft, "waiting", BLOCK);
  assert.deepEqual(log.filter((s) => s === "BEGIN" || s === "COMMIT"), ["BEGIN", "COMMIT"]);
  await assert.rejects(client.query("SELECT 1"), /no transaction/);
  await assert.rejects(runner.run(WS, () => runner.run("55555555-5555-4555-8555-555555555555", async () => 1)), /two workspaces/);
});

test("directory and draft store map pipeline ids such as p_<item> to uuids before binding $n::uuid (AC-R8.3, AC-R12.4a)", async () => {
  const { client, log } = fake(() => ({ rows: [{ id: "x", status: "active", phone: null, email: "a@x.in" }], rowCount: 1 }));
  const contact = await createPgPersonDirectory(client).get(WS, "p_s1");
  assert.equal(contact?.id, "p_s1");
  await createPgPersonDirectory(client).setStatus(WS, "p_s1", "withdrawn", BY);
  await createPgDraftStore(client).insert({ ...draft, personId: "p_s1" }, CREATE);
  await createPgDraftStore(client).forPerson(WS, "p_s1");
  const want = identityUuid(WS, "p_s1");
  const writes = body(log).filter((c) => !c.sql.startsWith("INSERT INTO audit_log"));
  const bound = writes.map((c) => c.params).filter((p) => p.includes(want));
  assert.equal(bound.length, 4);
  assert.ok(!body(log).some((c) => c.params.includes("p_s1")));
  // The status change's audit row names the person by the same uuid (CR1-R3.2).
  const audits = body(log).filter((c) => c.sql.startsWith("INSERT INTO audit_log"));
  assert.deepEqual(audits.map((c) => [c.params[3], c.params[5]]), [["person.status_change", want], ["draft.create", draft.id]]);
  assert.ok(audits.every((c) => !JSON.stringify(c.params).includes("p_s1")));
});
