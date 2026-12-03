// Migration 0036 and the phase M methods of src/ops/pg-store.ts against Postgres (CR-01 tasks 61.1, 62.1, 65.1; CR1-R55.1,
// CR1-R55.2, CR1-R55.4, CR1-R57.1, CR1-R58.1, CR1-R58.3, CR1-R59.2, CR1-R53.6, CR1-P9, CR1-P12). Skips unless
// AP_TEST_DATABASE_URL is set. Each test runs in one transaction that is rolled back: the store runs as ap_ops on the test's
// connection, and its catalogue transactions become savepoints there.
//   * ops_assign_plan, ops_add_charge and ops_close_plan_request each write exactly one ops_audit row, and refuse with a reason.
//   * Every catalogue write (plans, service charges, unit costs) writes exactly one ops_audit row in its transaction.
//   * A published plan version is unchanged after an edit (CR1-R55.2); the database refuses to change it directly.
//   * A charge keeps its copied price after the catalogue price changes (CR1-R58.3).
//   * ap_ops is refused on the four new workspace tables; ap_app has only the grants of the design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openPool, skip } from "./pg-helpers.ts";
import { addOperator, rolledBack, type Q } from "./ops-pg-fixtures.ts";
import { createOpsPgStore, type NewPlan, type OpsStore } from "../../src/ops/pg-store.ts";

const uniq = (): string => `pgt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

/** The ops store as ap_ops on the test's connection; a catalogue transaction (BEGIN, COMMIT, ROLLBACK) becomes a savepoint. */
function storeOn(q: Q): OpsStore {
  const conn = {
    query: (sql: string, params?: unknown[]) =>
      q(sql === "BEGIN" ? "SAVEPOINT ops_tx" : sql === "COMMIT" ? "RELEASE SAVEPOINT ops_tx" : sql === "ROLLBACK" ? "ROLLBACK TO SAVEPOINT ops_tx" : sql, params),
    release: () => undefined,
  };
  // A single statement of the store is autocommitted on the pool; here it gets its own savepoint, so a refusal raised by a
  // definer function leaves the test's transaction usable, as the pool's next statement would be.
  const single = async (sql: string, params?: unknown[]) => {
    await q("SAVEPOINT ops_stmt");
    try {
      const r = await q(sql, params);
      await q("RELEASE SAVEPOINT ops_stmt");
      return r;
    } catch (e) {
      await q("ROLLBACK TO SAVEPOINT ops_stmt");
      throw e;
    }
  };
  return createOpsPgStore({ query: single, connect: async () => conn });
}

const auditCount = async (q: Q, op: string): Promise<number> => Number((await q("SELECT count(*) AS n FROM ops_audit WHERE operator_id = $1::uuid", [op])).rows[0]?.n);
const lastAudit = async (q: Q, op: string) => (await q("SELECT action, target_kind, target_id, before, after FROM ops_audit WHERE operator_id = $1::uuid ORDER BY at DESC, id DESC LIMIT 1", [op])).rows[0];

/** A workspace with an owner member, written as ap_app. Returns the workspace and member ids. */
async function workspace(q: Q, opts: { demo?: boolean } = {}): Promise<{ ws: string; member: string }> {
  const ws = randomUUID();
  await q("SET LOCAL ROLE ap_app");
  await q("SELECT set_config('app.workspace_id', $1, true)", [ws]);
  await q(`INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'Plan fixture traders', 'k1', ${opts.demo ? "now() + interval '1 day'" : "NULL"})`, [ws]);
  const member = String((await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner') RETURNING id", [ws, randomUUID()])).rows[0]?.id);
  await q("RESET ROLE");
  await q("SELECT set_config('app.workspace_id', '', true)");
  return { ws, member };
}

const planInput = (code: string, over: Partial<NewPlan> = {}): NewPlan => ({
  code,
  name: "Test plan",
  description: "A plan for the tests.",
  priceMonthlyInr: 999,
  priceYearlyInr: 9990,
  features: ["Capture at events", "Imports"],
  displayOrder: 7,
  limits: { members: { value: 3, mode: "hard" }, captures_month: { value: 800, mode: "soft" } },
  ...over,
});

/** A published test plan made through the store; returns its id. */
async function publishedPlan(store: OpsStore, op: string, code = uniq(), over: Partial<NewPlan> = {}): Promise<string> {
  const made = await store.createPlan(planInput(code, over), op);
  assert.ok(made.ok, JSON.stringify(made));
  assert.ok((await store.publishPlan(made.value.id, op)).ok);
  return made.value.id;
}

test("CR1-R55.4, CR1-P12: ops_assign_plan opens a new current row, closes the old one, and writes exactly one ops_audit row each time", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      const { ws } = await workspace(q);
      const op = await addOperator(q);
      await q("SET LOCAL ROLE ap_ops");
      const store = storeOn(q);
      const code = uniq();
      const v1 = await publishedPlan(store, op, code);

      let n = await auditCount(q, op);
      const first = await store.assignPlan(ws, code, op);
      assert.ok(first.ok);
      assert.equal(await auditCount(q, op), n + 1, "one audit row");
      const a1 = await lastAudit(q, op);
      assert.deepEqual({ ...a1, after: undefined }, { action: "plan_assigned", target_kind: "workspace", target_id: ws, before: null, after: undefined });
      assert.deepEqual(a1?.after, { workspace_plan_id: first.value.workspacePlanId, plan_id: v1, plan_code: code, plan_version: 1 });

      // The same version again is refused and writes nothing.
      n = await auditCount(q, op);
      assert.deepEqual(await store.assignPlan(ws, v1, op), { ok: false, reason: "same_plan" });
      assert.equal(await auditCount(q, op), n);

      // A new published version, assigned by id: the first row is closed, the history kept.
      const draft = await store.createDraftVersion(v1, op);
      assert.ok(draft.ok);
      assert.deepEqual(await store.assignPlan(ws, draft.value.id, op), { ok: false, reason: "not_published" }, "a draft cannot be assigned");
      assert.ok((await store.editDraft(draft.value.id, { priceMonthlyInr: 1499, limits: { members: { value: 5, mode: "hard" } } }, op)).ok);
      assert.ok((await store.publishPlan(draft.value.id, op)).ok);
      n = await auditCount(q, op);
      const second = await store.assignPlan(ws, draft.value.id, op);
      assert.ok(second.ok);
      assert.equal(await auditCount(q, op), n + 1);
      assert.deepEqual((await lastAudit(q, op))?.before, { workspace_plan_id: first.value.workspacePlanId, plan_id: v1, plan_code: code, plan_version: 1 });

      await q("RESET ROLE");
      const rows = (await q("SELECT id, plan_version, ended_at IS NULL AS current, limits, price_monthly_inr, assigned_by FROM workspace_plans WHERE workspace_id = $1::uuid ORDER BY started_at, plan_version", [ws])).rows;
      assert.deepEqual(rows.map((r) => [r.plan_version, r.current]), [[1, false], [2, true]]);
      assert.deepEqual(rows[1]?.limits, { members: { value: 5, mode: "hard" }, captures_month: { value: 800, mode: "soft" } });
      assert.equal(rows[1]?.price_monthly_inr, 1499);
      assert.equal(rows[1]?.assigned_by, op);

      // The workspace reads its own plan rows as ap_app, in its scope only.
      await q("SET LOCAL ROLE ap_app");
      await q("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      assert.equal((await q("SELECT count(*)::int AS n FROM workspace_plans")).rows[0]?.n, 2);
      await q("SELECT set_config('app.workspace_id', $1, true)", [randomUUID()]);
      assert.equal((await q("SELECT count(*)::int AS n FROM workspace_plans WHERE workspace_id = $1::uuid", [ws])).rows[0]?.n, 0);
      await q("RESET ROLE");

      // The Workspaces tab's summary takes the plan from workspace_plans.
      await q("SET LOCAL ROLE ap_ops");
      const mine = (await store.workspaceSummary()).find((w) => w.id === ws);
      assert.deepEqual([mine?.planCode, mine?.planVersion, mine?.priceMonthlyInr], [code, 2, 1499]);
    });
  } finally {
    await pool.end();
  }
});

test("ops_assign_plan refuses an unknown plan or workspace and a disabled operator, and then writes no audit row", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      const { ws } = await workspace(q);
      const op = await addOperator(q);
      const disabled = await addOperator(q, { disabled: true });
      await q("SET LOCAL ROLE ap_ops");
      const store = storeOn(q);
      const code = await (async () => {
        const c = uniq();
        await publishedPlan(store, op, c);
        return c;
      })();
      const n = await auditCount(q, op);
      assert.deepEqual(await store.assignPlan(ws, uniq(), op), { ok: false, reason: "no_plan" });
      assert.deepEqual(await store.assignPlan(ws, randomUUID(), op), { ok: false, reason: "no_plan" });
      assert.deepEqual(await store.assignPlan(ws, "Not a code", op), { ok: false, reason: "no_plan" });
      assert.deepEqual(await store.assignPlan(randomUUID(), code, op), { ok: false, reason: "no_workspace" });
      assert.deepEqual(await store.assignPlan(ws, code, disabled), { ok: false, reason: "not_operator" });
      assert.deepEqual(await store.assignPlan(ws, code, randomUUID()), { ok: false, reason: "not_operator" });
      assert.equal(await auditCount(q, op), n);
      assert.equal(await auditCount(q, disabled), 0);
      await assert.rejects(store.assignPlan("not-a-uuid", code, op), /UUID/);
    });
  } finally {
    await pool.end();
  }
});

test("CR1-R58.3, CR1-P12: ops_add_charge copies the price, which stays after the catalogue price changes; one ops_audit row", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      const { ws } = await workspace(q);
      const op = await addOperator(q);
      await q("SET LOCAL ROLE ap_ops");
      const store = storeOn(q);
      const code = uniq();
      const made = await store.createCharge({ code, name: "Booth kit test", description: "A printed standee.", kind: "per_event", priceInr: 2500 }, op);
      assert.ok(made.ok);
      assert.deepEqual(await store.addCharge(ws, code, 2, null, op), { ok: false, reason: "no_charge" }, "a draft charge cannot be added");
      assert.ok((await store.publishCharge(made.value.id, op)).ok);

      const n = await auditCount(q, op);
      const added = await store.addCharge(ws, code, 2, "  For the Pune expo  ", op);
      assert.ok(added.ok);
      assert.equal(await auditCount(q, op), n + 1);
      const a = await lastAudit(q, op);
      assert.deepEqual({ ...a, after: undefined }, { action: "charge_added", target_kind: "workspace", target_id: ws, before: null, after: undefined });
      assert.deepEqual(a?.after, { workspace_charge_id: added.value.workspaceChargeId, charge_code: code, quantity: 2, unit_price_inr: 2500, total_inr: 5000, note: true });
      assert.ok(!JSON.stringify(a).includes("Pune"), "the note's text stays in the workspace row");

      // The catalogue price changes; the charge already added keeps 2,500.
      assert.ok((await store.editCharge(made.value.id, { priceInr: 4000 }, op)).ok);
      const month = String((await q("SELECT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM') AS m")).rows[0]?.m);
      const mine = (await store.workspaceCharges(month)).filter((c) => c.workspaceId === ws);
      assert.deepEqual(mine.map((c) => ({ ...c, addedAt: undefined })), [
        { id: added.value.workspaceChargeId, workspaceId: ws, code, name: "Booth kit test", kind: "per_event", quantity: 2, unitPriceInr: 2500, totalInr: 5000, addedAt: undefined },
      ]);
      assert.deepEqual((await store.workspaceCharges("2001-01")).filter((c) => c.workspaceId === ws), [], "another month has none");
      await q("RESET ROLE");
      const row = (await q("SELECT unit_price_inr, quantity, note FROM workspace_charges WHERE id = $1::uuid", [added.value.workspaceChargeId])).rows[0];
      assert.deepEqual(row, { unit_price_inr: 2500, quantity: 2, note: "For the Pune expo" });
      await q("SET LOCAL ROLE ap_ops");

      // A new charge added now copies the new price.
      const later = await store.addCharge(ws, code, 1, null, op);
      assert.ok(later.ok);
      assert.equal((await store.workspaceCharges(month)).find((c) => c.id === later.value.workspaceChargeId)?.unitPriceInr, 4000);

      const before = await auditCount(q, op);
      assert.deepEqual(await store.addCharge(ws, code, 0, null, op), { ok: false, reason: "bad_quantity" });
      assert.deepEqual(await store.addCharge(ws, code, 1001, null, op), { ok: false, reason: "bad_quantity" });
      assert.deepEqual(await store.addCharge(ws, code, 1, "x".repeat(301), op), { ok: false, reason: "bad_note" });
      assert.deepEqual(await store.addCharge(ws, uniq(), 1, null, op), { ok: false, reason: "no_charge" });
      assert.deepEqual(await store.addCharge(randomUUID(), code, 1, null, op), { ok: false, reason: "no_workspace" });
      assert.equal(await auditCount(q, op), before);
    });
  } finally {
    await pool.end();
  }
});

test("CR1-R59.2, CR1-P12: a plan request closed once with a note writes one ops_audit row; ops_plan_requests shows no person field", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const { ws, member } = await workspace(q);
      const op = await addOperator(q);
      await q("SET LOCAL ROLE ap_app");
      await q("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      const id = String((await q("INSERT INTO plan_requests (workspace_id, requested_plan_code, message, requested_by) VALUES ($1::uuid, 'growth', 'We are adding three people in January.', $2::uuid) RETURNING id", [ws, member])).rows[0]?.id);
      // The workspace may not close its own request.
      await fails("UPDATE plan_requests SET status = 'done' WHERE id = $1::uuid", [id], "42501");
      await q("RESET ROLE");
      await q("SELECT set_config('app.workspace_id', '', true)");
      const memberEmail = `owner.${randomUUID().slice(0, 8)}@example.com`;

      await q("SET LOCAL ROLE ap_ops");
      const store = storeOn(q);
      const open = (await store.planRequests("open")).filter((r) => r.workspaceId === ws);
      assert.deepEqual(open.map((r) => ({ ...r, createdAt: undefined })), [
        { id, workspaceId: ws, workspaceName: "Plan fixture traders", requestedPlanCode: "growth", message: "We are adding three people in January.", status: "open", operatorNote: null, createdAt: undefined, closedAt: null },
      ]);
      const cols = ((await q("SELECT * FROM ops_plan_requests(NULL) LIMIT 1")) as { fields?: { name: string }[] }).fields ?? [];
      assert.ok(cols.length > 0 && !cols.some((c) => /email|requested_by|user/.test(c.name)), "no column about the person who asked");
      assert.ok(!JSON.stringify(await store.planRequests(null)).includes(memberEmail));

      const n = await auditCount(q, op);
      assert.deepEqual(await store.closePlanRequest(id, "done", "Moved to Growth from 1 January.", op), { ok: true, value: { workspaceId: ws } });
      assert.equal(await auditCount(q, op), n + 1);
      assert.deepEqual(await lastAudit(q, op), {
        action: "plan_request_closed",
        target_kind: "plan_request",
        target_id: id,
        before: { status: "open", workspace_id: ws, requested_plan_code: "growth" },
        after: { status: "done", workspace_id: ws, note: true },
      });
      assert.deepEqual(await store.closePlanRequest(id, "declined", null, op), { ok: false, reason: "not_open" });
      assert.deepEqual(await store.closePlanRequest(randomUUID(), "done", null, op), { ok: false, reason: "no_request" });
      assert.deepEqual(await store.closePlanRequest(id, "open" as "done", null, op), { ok: false, reason: "bad_status" });
      assert.equal(await auditCount(q, op), n + 1, "the refusals wrote nothing");
      assert.deepEqual((await store.planRequests("open")).filter((r) => r.workspaceId === ws), []);
      const done = (await store.planRequests("done")).find((r) => r.id === id);
      assert.equal(done?.operatorNote, "Moved to Growth from 1 January.");
      assert.ok(done?.closedAt instanceof Date);

      // The owner sees the note on their own request.
      await q("RESET ROLE");
      await q("SET LOCAL ROLE ap_app");
      await q("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      assert.deepEqual((await q("SELECT status, operator_note FROM plan_requests WHERE id = $1::uuid", [id])).rows[0], { status: "done", operator_note: "Moved to Growth from 1 January." });
    });
  } finally {
    await pool.end();
  }
});

test("CR1-R55.2: a published version is unchanged after an edit; the database refuses to change it or its limits", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const op = await addOperator(q);
      await q("SET LOCAL ROLE ap_ops");
      const store = storeOn(q);
      const code = uniq();
      const v1 = await publishedPlan(store, op, code);
      const published = (await store.plans()).find((p) => p.id === v1);
      assert.equal(published?.state, "published");

      // Editing the published version itself is refused; the edit goes into a new draft version.
      assert.deepEqual(await store.editDraft(v1, { priceMonthlyInr: 1 }, op), { ok: false, reason: "not_draft" });
      const draft = await store.createDraftVersion(v1, op);
      assert.ok(draft.ok);
      assert.equal(draft.value.version, 2);
      assert.deepEqual(await store.createDraftVersion(v1, op), { ok: false, reason: "draft_exists" }, "one draft per code");
      assert.ok((await store.editDraft(draft.value.id, { name: "Test plan, new", priceMonthlyInr: 1299, features: ["Everything before", "More"], limits: { members: { value: 6, mode: "soft" } } }, op)).ok);

      const after = await store.plans();
      assert.deepEqual(after.find((p) => p.id === v1), published, "the published version is exactly as it was");
      const v2 = after.find((p) => p.id === draft.value.id);
      assert.deepEqual([v2?.state, v2?.name, v2?.priceMonthlyInr, v2?.limits], ["draft", "Test plan, new", 1299, { members: { value: 6, mode: "soft" }, captures_month: { value: 800, mode: "soft" } }]);

      // The database itself refuses (even outside the store): fields, limits, and moving back to draft.
      await fails("UPDATE plans SET price_monthly_inr = 1 WHERE id = $1::uuid", [v1], "23000");
      await fails("UPDATE plans SET name = 'Changed' WHERE id = $1::uuid", [v1], "23000");
      await fails("UPDATE plans SET features = '[]'::jsonb WHERE id = $1::uuid", [v1], "23000");
      await fails("UPDATE plans SET state = 'draft' WHERE id = $1::uuid", [v1], "23000");
      await fails("UPDATE plans SET version = 9 WHERE id = $1::uuid", [draft.value.id], "23000");
      await fails("UPDATE plan_limits SET value = 99 WHERE plan_id = $1::uuid", [v1], "23000");
      await fails("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'mcp_keys', 1, 'hard')", [v1], "23000");
      await q("RESET ROLE");
      await fails("DELETE FROM plan_limits WHERE plan_id = $1::uuid", [v1], "23000");
      await q("SET LOCAL ROLE ap_ops");
      // What may change on a published version: its display order, and retiring it.
      await q("UPDATE plans SET display_order = 3 WHERE id = $1::uuid", [v1]);
      assert.ok((await store.retirePlan(v1, op)).ok);
      await fails("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [v1], "23000");
      assert.deepEqual(await store.retirePlan(v1, op), { ok: false, reason: "retired" });
      assert.deepEqual(await store.publishPlan(v1, op), { ok: false, reason: "not_draft" });
    });
  } finally {
    await pool.end();
  }
});

test("CR1-R55.1, CR1-R58.1, CR1-R57.1, CR1-P12: every catalogue write writes exactly one ops_audit row; refusals write none", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      const op = await addOperator(q);
      const disabled = await addOperator(q, { disabled: true });
      await q("SET LOCAL ROLE ap_ops");
      const store = storeOn(q);
      const once = async <T>(action: string, run: () => Promise<{ ok: boolean } & T>): Promise<T> => {
        const n = await auditCount(q, op);
        const r = await run();
        assert.ok(r.ok, `${action}: ${JSON.stringify(r)}`);
        assert.equal(await auditCount(q, op), n + 1, action);
        assert.equal((await lastAudit(q, op))?.action, action);
        return r;
      };
      const refused = async (reason: string, run: () => Promise<unknown>): Promise<void> => {
        const n = await auditCount(q, op);
        assert.deepEqual(await run(), { ok: false, reason });
        assert.equal(await auditCount(q, op), n, reason);
      };

      const a = uniq();
      const b = uniq();
      const pa = (await once("plan_created", () => store.createPlan(planInput(a), op))) as unknown as { value: { id: string } };
      const pb = (await once("plan_created", () => store.createPlan(planInput(b, { priceMonthlyInr: null, priceYearlyInr: null }), op))) as unknown as { value: { id: string } };
      const created = await lastAudit(q, op);
      assert.deepEqual(created?.before, null);
      assert.equal((created?.after as { code?: string }).code, b);
      await once("plan_edited", () => store.editDraft(pa.value.id, { description: "Edited." }, op));
      await once("plan_published", () => store.publishPlan(pa.value.id, op));
      await once("plan_version_created", () => store.createDraftVersion(pa.value.id, op));
      await once("plan_retired", () => store.retirePlan(pb.value.id, op));
      await once("plans_reordered", () => store.reorderPlans([b, a], op));
      const versions = (await store.plans()).filter((p) => p.code === a || p.code === b);
      assert.deepEqual(versions.map((p) => [p.code, p.version, p.displayOrder, p.state]), [
        [b, 1, 0, "retired"],
        [a, 2, 1, "draft"],
        [a, 1, 1, "published"],
      ]);
      await refused("duplicate", () => store.createPlan(planInput(a), op));
      await refused("invalid", () => store.createPlan(planInput("Bad Code"), op));
      await refused("invalid", () => store.createPlan(planInput(uniq(), { priceMonthlyInr: -1 }), op));
      await refused("invalid", () => store.createPlan(planInput(uniq(), { limits: { members: { value: 1.5, mode: "hard" } } }), op));
      await refused("invalid", () => store.editDraft(pa.value.id, { name: "" }, op));
      await refused("no_plan", () => store.publishPlan(randomUUID(), op));
      await refused("no_plan", () => store.reorderPlans([a, uniq()], op));
      await refused("invalid", () => store.reorderPlans([a, a], op));
      await refused("not_operator", () => store.createPlan(planInput(uniq()), disabled));

      const c = uniq();
      const ch = (await once("charge_created", () => store.createCharge({ code: c, name: "Training", description: "", kind: "one_time", priceInr: null }, op))) as unknown as { value: { id: string } };
      await refused("no_price", () => store.publishCharge(ch.value.id, op));
      await once("charge_edited", () => store.editCharge(ch.value.id, { priceInr: 5000, description: "A session for the team." }, op));
      await once("charge_published", () => store.publishCharge(ch.value.id, op));
      await refused("not_draft", () => store.publishCharge(ch.value.id, op));
      await refused("no_price", () => store.editCharge(ch.value.id, { priceInr: null }, op));
      await refused("duplicate", () => store.createCharge({ code: c, name: "Again", description: "", kind: "monthly", priceInr: 1 }, op));
      await once("charge_retired", () => store.retireCharge(ch.value.id, op));
      await refused("retired", () => store.editCharge(ch.value.id, { name: "Back" }, op));
      const listed = (await store.serviceCharges()).find((x) => x.id === ch.value.id);
      assert.deepEqual({ ...listed, createdAt: undefined }, { id: ch.value.id, code: c, name: "Training", description: "A session for the team.", kind: "one_time", priceInr: 5000, state: "retired", createdAt: undefined });

      const model = `model-${uniq()}`;
      await once("unit_cost_added", () => store.addUnitCost({ key: "ai_input_per_1k_tokens", model, valueInr: 0.0125, effectiveFrom: "2026-12-01", sharing: null }, op));
      await once("unit_cost_added", () => store.addUnitCost({ key: "ai_input_per_1k_tokens", model, valueInr: 0.02, effectiveFrom: "2027-01-01", sharing: null }, op));
      await once("unit_cost_added", () => store.addUnitCost({ key: "fixed_monthly", model: null, valueInr: 12000, effectiveFrom: "2001-01-01", sharing: "usage" }, op));
      await refused("duplicate", () => store.addUnitCost({ key: "ai_input_per_1k_tokens", model, valueInr: 1, effectiveFrom: "2026-12-01", sharing: null }, op));
      await refused("invalid", () => store.addUnitCost({ key: "ai_output_per_1k_tokens", model: null, valueInr: 1, effectiveFrom: "2026-12-01", sharing: null }, op));
      await refused("invalid", () => store.addUnitCost({ key: "fixed_monthly", model: null, valueInr: 1, effectiveFrom: "2026-12-01", sharing: null }, op));
      await refused("invalid", () => store.addUnitCost({ key: "storage_per_gb_month", model: null, valueInr: 0.00001, effectiveFrom: "2026-12-01", sharing: null }, op));
      await refused("invalid", () => store.addUnitCost({ key: "storage_per_gb_month", model: null, valueInr: 1, effectiveFrom: "2026-02-30", sharing: null }, op));
      const costs = (await store.unitCosts()).filter((u) => u.model === model);
      assert.deepEqual(costs.map((u) => [u.key, u.valueInr, u.effectiveFrom, u.sharing]), [
        ["ai_input_per_1k_tokens", 0.02, "2027-01-01", null],
        ["ai_input_per_1k_tokens", 0.0125, "2026-12-01", null],
      ]);
      assert.ok((await store.unitCosts()).some((u) => u.key === "fixed_monthly" && u.sharing === "usage" && u.valueInr === 12000));
    });
  } finally {
    await pool.end();
  }
});

test("CR1-R53.6: ap_ops has no grant on the new workspace tables; ap_app holds exactly the design's grants on them", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q, fails) => {
      const { ws, member } = await workspace(q);
      await q("SET LOCAL ROLE ap_ops");
      for (const t of ["workspace_plans", "workspace_charges", "usage_counters", "plan_requests"]) {
        await fails(`SELECT * FROM ${t} LIMIT 1`, [], "42501");
        await fails(`DELETE FROM ${t}`, [], "42501");
      }
      await fails("INSERT INTO usage_counters (workspace_id, month, key, value) VALUES ($1::uuid, '2026-12-01', 'captures_month', 1)", [ws], "42501");
      await fails("SELECT assign_demo_plan($1::uuid)", [ws], "42501");
      await q("RESET ROLE");
      await q("SET LOCAL ROLE ap_app");
      await q("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      await fails("INSERT INTO workspace_plans (workspace_id, plan_id, plan_code, plan_version, plan_name) VALUES ($1::uuid, $2::uuid, 'demo', 1, 'Demo')", [ws, randomUUID()], "42501");
      await fails("UPDATE workspace_plans SET ended_at = now()", [], "42501");
      await fails("INSERT INTO workspace_charges (workspace_id, charge_id, code, name, kind, unit_price_inr, quantity, added_by) VALUES ($1::uuid, $2::uuid, 'x_y', 'X', 'one_time', 1, 1, $2::uuid)", [ws, randomUUID()], "42501");
      await fails("DELETE FROM usage_counters", [], "42501");
      await fails("DELETE FROM plan_requests", [], "42501");
      await fails("SELECT * FROM ops_plan_requests(NULL)", [], "42501");
      await q("INSERT INTO usage_counters (workspace_id, month, key, value) VALUES ($1::uuid, '2026-12-01', 'captures_month', 1)", [ws]);
      await q("UPDATE usage_counters SET value = 2 WHERE workspace_id = $1::uuid", [ws]);
      await fails("INSERT INTO usage_counters (workspace_id, month, key, value) VALUES ($1::uuid, '2026-12-02', 'captures_month', 1)", [ws], "23514");
      await q("INSERT INTO plan_requests (workspace_id, requested_plan_code, requested_by) VALUES ($1::uuid, 'growth', $2::uuid)", [ws, member]);
      // Another workspace's row is refused by the policy.
      await fails("INSERT INTO usage_counters (workspace_id, month, key, value) VALUES ($1::uuid, '2026-12-01', 'imports_month', 1)", [randomUUID()], "42501");
    });
    const grants = (
      await pool.query(
        "SELECT table_name, grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privs FROM information_schema.role_table_grants " +
          "WHERE table_name IN ('workspace_plans', 'workspace_charges', 'usage_counters', 'plan_requests') AND grantee NOT IN ('ap_migrator') GROUP BY 1, 2 ORDER BY 1, 2",
      )
    ).rows;
    assert.deepEqual(grants, [
      { table_name: "plan_requests", grantee: "ap_app", privs: "INSERT,SELECT" },
      { table_name: "plan_requests", grantee: "ap_demo_purger", privs: "DELETE,SELECT" },
      { table_name: "plan_requests", grantee: "ap_ops_definer", privs: "SELECT" },
      { table_name: "usage_counters", grantee: "ap_app", privs: "INSERT,SELECT,UPDATE" },
      { table_name: "usage_counters", grantee: "ap_demo_purger", privs: "DELETE,SELECT" },
      { table_name: "usage_counters", grantee: "ap_ops_definer", privs: "SELECT" },
      { table_name: "workspace_charges", grantee: "ap_app", privs: "SELECT" },
      { table_name: "workspace_charges", grantee: "ap_demo_purger", privs: "DELETE,SELECT" },
      { table_name: "workspace_charges", grantee: "ap_ops_definer", privs: "INSERT,SELECT" },
      { table_name: "workspace_plans", grantee: "ap_app", privs: "SELECT" },
      { table_name: "workspace_plans", grantee: "ap_definer", privs: "INSERT,SELECT" },
      { table_name: "workspace_plans", grantee: "ap_demo_purger", privs: "DELETE,SELECT" },
      { table_name: "workspace_plans", grantee: "ap_ops_definer", privs: "INSERT,SELECT" },
    ]);
  } finally {
    await pool.end();
  }
});
