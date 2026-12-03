// The /admin Plan and usage store against Postgres (CR-01 task 65.2; CR1-R59.1, CR1-R59.2, CR1-R51.3, CR1-R1). Skips unless
// AP_TEST_DATABASE_URL is set (migrations up to 0036 applied).
//   * loadPlanUsage reads, as ap_app in one workspace transaction: the plan in use, the level of each limited key, this month's
//     service charges at their copied price, the workspace's requests and the published plans an owner may ask for (no Demo).
//   * createPlanRequest writes one plan_requests row and exactly one masked audit_log row (no message text) in one
//     transaction; one open request at a time, also for two posts at once; only a published plan; never from a demo copy.
//   * Once an operator closes the request (ops_close_plan_request), the owner sees the note and may ask again.
//   * Another workspace sees none of it (forced RLS).
// DATA LEFT BEHIND: the test workspaces, plans and charges, as in the other Postgres tests (audit_log is append-only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPlanRequest, loadPlanUsage } from "../../src/views/admin-plan-store.ts";
import { asRole, openPool, skip, type Pool } from "./pg-helpers.ts";
import { BOX, HASH } from "./ops-pg-fixtures.ts";

interface Ctx {
  admin: Pool;
  app: Pool;
  client: TxClient;
}

async function open(): Promise<Ctx> {
  const admin = await openPool(undefined, 8);
  const app = await openPool("ap_app", 8);
  // The production shape: every store call is one workspace transaction on its own connection (createPgTx).
  const client: TxClient = { query: () => Promise.reject(new Error("unscoped")), scoped: createPgTx(app as unknown as PgPool).client.scoped };
  return { admin, app, client };
}
const close = async (c: Ctx): Promise<void> => {
  await c.app.end();
  await c.admin.end();
};

const uniq = (p: string): string => `${p}_${randomUUID().replace(/-/g, "").slice(0, 10)}`;

/** A real sign-up: a workspace and its owner member (auth_create_account). */
async function owner(c: Ctx, name = "plan-usage-pg"): Promise<{ ws: string; member: string }> {
  const e = `owner-${randomUUID().slice(0, 8)}@example.test`;
  const r = await asRole(c.admin, "ap_web_login", null, async (q) => (await q("SELECT workspace_id, member_id FROM auth_create_account($1, 'hash', $2, 'k1')", [e, name])).rows[0]);
  return { ws: String(r?.workspace_id), member: String(r?.member_id) };
}

/** A published plan with a price and limits, written as ap_ops writes the catalogue (draft, limits, then published). */
async function publishedPlan(c: Ctx, price: number | null): Promise<{ id: string; code: string; name: string }> {
  const code = uniq("pgt_plan");
  const name = `Plan ${code.slice(-4)}`;
  const id = await asRole(c.admin, "ap_ops", null, async (q) => {
    const pid = String((await q("INSERT INTO plans (code, version, name, description, price_monthly_inr, features, display_order, state) VALUES ($1, 1, $2, '', $3, '[]'::jsonb, 50, 'draft') RETURNING id", [code, name, price])).rows[0]?.id);
    await q("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'captures_month', 50, 'soft'), ($1::uuid, 'members', 3, 'hard'), ($1::uuid, 'mcp_calls_minute', 60, 'hard')", [pid]);
    await q("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [pid]);
    return pid;
  });
  return { id, code, name };
}

async function operator(c: Ctx): Promise<string> {
  return asRole(c.admin, "ap_ops", null, async (q) => String((await q("INSERT INTO operators (email, password_hash, totp_secret_box) VALUES ($1, $2, $3) RETURNING id", [`ops-${randomUUID().slice(0, 8)}@example.com`, HASH, BOX])).rows[0]?.id));
}

const auditRows = (c: Ctx, ws: string) =>
  asRole(c.admin, "ap_app", ws, async (q) => (await q("SELECT action, entity, entity_id, actor, after FROM audit_log WHERE workspace_id = $1::uuid AND action LIKE 'plan_request.%' ORDER BY created_at", [ws])).rows);

test("loadPlanUsage: the plan, each limited key's level, this month's charges at the copied price, and the plans to ask for", { skip }, async () => {
  const c = await open();
  try {
    const { ws } = await owner(c);
    const plan = await publishedPlan(c, 999);
    const op = await operator(c);
    await asRole(c.admin, "ap_ops", null, (q) => q("SELECT ops_assign_plan($1::uuid, $2, $3::uuid)", [ws, plan.id, op]));
    const chargeCode = uniq("pgt_chg");
    await asRole(c.admin, "ap_ops", null, (q) => q("INSERT INTO service_charges (code, name, kind, price_inr, state) VALUES ($1, 'Set-up day', 'one_time', 5000, 'published')", [chargeCode]));
    await asRole(c.admin, "ap_ops", null, (q) => q("SELECT ops_add_charge($1::uuid, $2, 2, 'In Pune', $3::uuid)", [ws, chargeCode, op]));
    // A later catalogue price does not change the copied one (CR1-R58.3).
    await asRole(c.admin, "ap_ops", null, (q) => q("UPDATE service_charges SET price_inr = 9000 WHERE code = $1", [chargeCode]));
    await c.admin.query(
      "INSERT INTO usage_counters (workspace_id, month, key, value, overage) VALUES ($1::uuid, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 'captures_month', 41, 0)",
      [ws],
    );

    const r = await loadPlanUsage(c.client, ws);
    assert.equal(r.plan?.code, plan.code);
    assert.equal(r.plan?.priceMonthlyInr, 999);
    assert.deepEqual(r.levels, { captures_month: 41, members: 1 }, "the minute key has no level");
    assert.deepEqual(r.counters.captures_month, { value: 41, overage: 0 });
    assert.deepEqual(r.charges.map((x) => [x.code, x.unitPriceInr, x.quantity]), [[chargeCode, 5000, 2]]);
    assert.ok(r.published.some((p) => p.code === plan.code && p.priceMonthlyInr === 999));
    assert.ok(!r.published.some((p) => p.code === "demo"), "the Demo plan is never offered");
    assert.equal(r.demo, false);
    assert.equal(r.month, new Date().toISOString().slice(0, 7));
  } finally {
    await close(c);
  }
});

test("createPlanRequest: one row and one masked audit row; one open request at a time; only a published plan", { skip }, async () => {
  const c = await open();
  try {
    const { ws, member } = await owner(c);
    const plan = await publishedPlan(c, null);
    const r = await createPlanRequest(c.client, ws, member, { code: plan.code, message: "We are three now. Call asha@example.com" });
    assert.equal(r.ok, true);
    const rows = await asRole(c.admin, "ap_app", ws, async (q) => (await q("SELECT id, requested_plan_code, message, status, requested_by FROM plan_requests WHERE workspace_id = $1::uuid", [ws])).rows);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]?.requested_plan_code, rows[0]?.status, rows[0]?.requested_by], [plan.code, "open", member]);
    const audit = await auditRows(c, ws);
    assert.equal(audit.length, 1, "exactly one audit row");
    assert.deepEqual([audit[0]?.action, audit[0]?.entity, audit[0]?.actor], ["plan_request.create", "plan_request", member]);
    assert.equal(audit[0]?.entity_id, rows[0]?.id);
    assert.deepEqual(audit[0]?.after, { requested_plan_code: plan.code, status: "open", message: true });
    assert.ok(!JSON.stringify(audit).includes("example.com"), "the message is not in the audit row");

    assert.deepEqual(await createPlanRequest(c.client, ws, member, { code: plan.code, message: null }), { ok: false, code: "open_exists" });
    const other = await owner(c);
    assert.deepEqual(await createPlanRequest(c.client, other.ws, other.member, { code: "demo", message: null }), { ok: false, code: "bad_plan" });
    assert.deepEqual(await createPlanRequest(c.client, other.ws, other.member, { code: uniq("pgt_none"), message: null }), { ok: false, code: "bad_plan" });
    assert.equal((await auditRows(c, other.ws)).length, 0, "a refusal writes nothing");
    // Another workspace sees none of the first one's requests.
    assert.deepEqual((await loadPlanUsage(c.client, other.ws)).requests, []);
  } finally {
    await close(c);
  }
});

test("two requests at once: exactly one is recorded", { skip }, async () => {
  const c = await open();
  try {
    const { ws, member } = await owner(c);
    const plan = await publishedPlan(c, 499);
    const results = await Promise.all([1, 2, 3].map(() => createPlanRequest(c.client, ws, member, { code: plan.code, message: null })));
    assert.equal(results.filter((x) => x.ok).length, 1);
    assert.deepEqual(results.filter((x) => !x.ok), [
      { ok: false, code: "open_exists" },
      { ok: false, code: "open_exists" },
    ]);
    assert.equal((await auditRows(c, ws)).length, 1);
  } finally {
    await close(c);
  }
});

test("closed by an operator with a note: the owner sees the note and may ask again; a demo copy cannot ask", { skip }, async () => {
  const c = await open();
  try {
    const { ws, member } = await owner(c);
    const plan = await publishedPlan(c, 1999);
    const op = await operator(c);
    const first = await createPlanRequest(c.client, ws, member, { code: plan.code, message: null });
    assert.ok(first.ok);
    await asRole(c.admin, "ap_ops", null, (q) => q("SELECT ops_close_plan_request($1::uuid, 'done', 'Moved you to the new plan.', $2::uuid)", [first.id, op]));
    const seen = await loadPlanUsage(c.client, ws);
    assert.deepEqual(seen.requests.map((r) => [r.status, r.operatorNote, r.closedAt !== null]), [["done", "Moved you to the new plan.", true]]);
    const again = await createPlanRequest(c.client, ws, member, { code: plan.code, message: "One more change." });
    assert.equal(again.ok, true);
    assert.deepEqual((await loadPlanUsage(c.client, ws)).requests.map((r) => r.status), ["open", "done"]);

    // A demo copy has its expiry from the insert on (it cannot be set later). The refusal comes before any member is needed.
    const demo = randomUUID();
    await asRole(c.admin, "ap_app", demo, (q) => q("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'plan-usage-demo', 'k1', now() + interval '1 day')", [demo]));
    assert.deepEqual(await createPlanRequest(c.client, demo, randomUUID(), { code: plan.code, message: null }), { ok: false, code: "demo" });
    assert.equal((await loadPlanUsage(c.client, demo)).demo, true);
    assert.equal((await auditRows(c, demo)).length, 0);
  } finally {
    await close(c);
  }
});
