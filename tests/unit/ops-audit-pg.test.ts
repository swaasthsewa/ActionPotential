// CR-01 task 59.2 (CR1-R54.7, CR1-R53.5, CR1-R53.6): the Operator audit reads of src/ops/pg-store.ts, run as ap_ops against
// Postgres: newest first, the operator's email, filters by operator, action and UTC days (both days included, edges at
// 00:00 UTC), pages with hasMore, the filter choices, and malformed input refused before any query. Skips unless
// AP_TEST_DATABASE_URL is set. One rolled-back transaction, so no operator or audit row is left behind; every assertion
// filters by this test's operators, because other files may write ops_audit rows at the same time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPool, skip } from "./pg-helpers.ts";
import { addOperator, rolledBack, type Q } from "./ops-pg-fixtures.ts";
import { createOpsPgStore, OPS_AUDIT_MAX_LIMIT } from "../../src/ops/pg-store.ts";

async function audit(q: Q, operator: string, action: string, at: string, after: unknown = null): Promise<void> {
  await q("SET LOCAL ROLE ap_ops");
  await q("INSERT INTO ops_audit (operator_id, action, target_kind, target_id, before, after, at) VALUES ($1::uuid, $2, 'job', 'target-1', NULL, $3::jsonb, $4::timestamptz)", [
    operator,
    action,
    after === null ? null : JSON.stringify(after),
    at,
  ]);
  await q("RESET ROLE");
}

test("auditPage: newest first with the operator's email, filtered by operator, action and UTC days, paged", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      const one = await addOperator(q);
      const two = await addOperator(q);
      const email = String((await q("SELECT email FROM operators WHERE id = $1::uuid", [one])).rows[0]?.email);
      await audit(q, one, "signed_in", "2026-11-30T23:59:59.999Z");
      await audit(q, one, "demo_purge_queued", "2026-12-01T00:00:00.000Z", { queue: "demo_cleanup" });
      await audit(q, one, "signed_out", "2026-12-02T23:59:59.999Z");
      await audit(q, one, "signed_in", "2026-12-03T00:00:00.000Z");
      await audit(q, two, "demo_purge_queued", "2026-12-01T12:00:00.000Z");

      await q("SET LOCAL ROLE ap_ops");
      const store = createOpsPgStore({ query: q });
      const base = { operatorId: one, action: null, from: null, to: null, limit: 50, offset: 0 };

      const all = await store.auditPage(base);
      assert.equal(all.hasMore, false);
      assert.deepEqual(
        all.rows.map((r) => [r.action, r.at.toISOString()]),
        [
          ["signed_in", "2026-12-03T00:00:00.000Z"],
          ["signed_out", "2026-12-02T23:59:59.999Z"],
          ["demo_purge_queued", "2026-12-01T00:00:00.000Z"],
          ["signed_in", "2026-11-30T23:59:59.999Z"],
        ],
      );
      assert.ok(all.rows.every((r) => r.operatorId === one && r.operatorEmail === email && r.targetKind === "job" && r.targetId === "target-1"));
      assert.deepEqual(all.rows[2]?.after, { queue: "demo_cleanup" });
      assert.equal(all.rows[2]?.before, null);

      // Both days are included, from 00:00 UTC of From to the end of To.
      const days = await store.auditPage({ ...base, from: "2026-12-01", to: "2026-12-02" });
      assert.deepEqual(days.rows.map((r) => r.action), ["signed_out", "demo_purge_queued"]);
      assert.deepEqual((await store.auditPage({ ...base, from: "2026-12-03" })).rows.map((r) => r.action), ["signed_in"]);
      assert.equal((await store.auditPage({ ...base, to: "2026-11-30" })).rows.length, 1);

      // By action, for one operator and for both.
      assert.deepEqual((await store.auditPage({ ...base, action: "signed_in" })).rows.length, 2);
      const purges = await store.auditPage({ ...base, operatorId: null, action: "demo_purge_queued", from: "2026-12-01", to: "2026-12-01" });
      for (const id of [one, two]) assert.ok(purges.rows.some((r) => r.operatorId === id), id);

      // Pages.
      const first = await store.auditPage({ ...base, limit: 3 });
      assert.deepEqual([first.rows.length, first.hasMore], [3, true]);
      const second = await store.auditPage({ ...base, limit: 3, offset: 3 });
      assert.deepEqual([second.rows.length, second.hasMore, second.rows[0]?.at.toISOString()], [1, false, "2026-11-30T23:59:59.999Z"]);

      const choices = await store.auditChoices();
      for (const id of [one, two]) assert.ok(choices.operators.some((o) => o.id === id && o.email.endsWith("@example.com")));
      for (const a of ["demo_purge_queued", "signed_in", "signed_out"]) assert.ok(choices.actions.includes(a), a);
      assert.deepEqual(choices.actions, [...choices.actions].sort());
    });
  } finally {
    await pool.end();
  }
});

test("auditPage refuses malformed filters before any query", async () => {
  const sent: string[] = [];
  const store = createOpsPgStore({
    query: async (sql: string) => {
      sent.push(sql);
      return { rows: [] };
    },
  } as unknown as Parameters<typeof createOpsPgStore>[0]);
  const base = { operatorId: null, action: null, from: null, to: null, limit: 50, offset: 0 };
  await assert.rejects(store.auditPage({ ...base, operatorId: "1 OR 1=1" }), /UUID/);
  await assert.rejects(store.auditPage({ ...base, action: "Signed In" }), /action/);
  await assert.rejects(store.auditPage({ ...base, from: "2026-02-30" }), /YYYY-MM-DD/);
  await assert.rejects(store.auditPage({ ...base, limit: OPS_AUDIT_MAX_LIMIT + 1 }), /limit/);
  await assert.rejects(store.auditPage({ ...base, offset: -1 }), /offset/);
  assert.deepEqual(sent, []);
  await store.auditPage(base);
  assert.equal(sent.length, 1);
});
