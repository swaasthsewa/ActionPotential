// src/platform/limits/pg-store.ts and migration 0036 against Postgres (CR-01 tasks 61.1, 63.1; CR1-R56.1, CR1-R56.2,
// CR1-R56.5, CR1-R56.8, CR1-P11). Skips unless AP_TEST_DATABASE_URL is set.
//   * CR1-P11: a count made in an action's transaction goes away when the action rolls back, and stays when it commits.
//   * Two concurrent actions cannot both take the last place under a hard limit (a month counter and a standing key).
//   * A soft limit counts on and records the overage; a correction lowers both. No plan: nothing limited, still counted.
//   * CR1-R56.8: a demo copy is given the published Demo plan in its own transaction.
// The plan rows here are written straight into workspace_plans by the test's superuser connection, with test limits; the
// operator path (ops_assign_plan) is covered by tests/unit/ops-plans-pg.test.ts. DATA LEFT BEHIND: the test workspaces, as in
// the other Postgres tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asRole, hasCode, openPool, skip, type Conn, type Pool } from "./pg-helpers.ts";
import { checkAndCount, count, currentPlan, level, monthUsage, planLimits, usage } from "../../src/platform/limits/pg-store.ts";
import { monthOf, type PlanLimits } from "../../src/platform/limits/index.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { signInAsPersona } from "../../src/modules/demo/index.ts";
import { createPgDemoStore } from "../../src/modules/demo/pg-store.ts";
import { PROPOSED_PLANS } from "../../src/views/pricing.ts";

const MASTER = "test-master-key-not-a-secret-0123456789";

/** A committed workspace (as ap_app) with an owner member, and, with `limits`, a current plan row holding them. */
async function workspaceWith(admin: Pool, limits: PlanLimits | null): Promise<string> {
  const ws = randomUUID();
  await asRole(admin, "ap_app", ws, async (q) => {
    await q("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'limits-test', 'k1')", [ws]);
  });
  if (limits) {
    // Any plan version will do as the reference; the row's own copy of the limits is what the store reads.
    await admin.query(
      "INSERT INTO workspace_plans (workspace_id, plan_id, plan_code, plan_version, plan_name, limits) SELECT $1::uuid, p.id, 'pgt_limits', 1, 'Limits test', $2::jsonb FROM plans p WHERE p.code = 'demo' ORDER BY p.version LIMIT 1",
      [ws, JSON.stringify(limits)],
    );
  }
  return ws;
}

/** An open transaction as ap_app in the workspace, on its own connection. */
async function begin(pool: Pool, ws: string): Promise<{ tx: TxClient; c: Conn; commit: () => Promise<void>; rollback: () => Promise<void> }> {
  const c = await pool.connect();
  await c.query("BEGIN");
  await c.query("SET LOCAL ROLE ap_app");
  await c.query("SELECT set_config('app.workspace_id', $1, true)", [ws]);
  const end = async (sql: string) => {
    try {
      await c.query(sql);
    } finally {
      c.release();
    }
  };
  return { tx: { query: (sql, params) => c.query(sql, params) }, c, commit: () => end("COMMIT"), rollback: () => end("ROLLBACK") };
}

const inWs = <T>(pool: Pool, ws: string, fn: (tx: TxClient) => Promise<T>): Promise<T> => asRole(pool, "ap_app", ws, (q) => fn({ query: q }));

test("CR1-P11: a count made in a rolled-back action leaves nothing; a committed one stays", { skip }, async () => {
  const admin = await openPool();
  try {
    const ws = await workspaceWith(admin, { captures_month: { value: 100, mode: "soft" } });
    const now = new Date();
    const month = monthOf(now);

    const a = await begin(admin, ws);
    const d = await checkAndCount(a.tx, ws, "captures_month", 1, now);
    assert.equal(d.outcome, "allow");
    // The counted action itself, in the same transaction.
    await a.tx.query("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Rolled back expo', 'expo')", [ws]);
    assert.deepEqual(await usage(a.tx, ws, month, "captures_month"), { value: 1, overage: 0 }, "the action sees its own count");
    await a.rollback();
    assert.deepEqual(await inWs(admin, ws, (tx) => usage(tx, ws, month, "captures_month")), { value: 0, overage: 0 }, "no count after the rollback");
    assert.equal(await inWs(admin, ws, (tx) => level(tx, ws, "events_active", now)), 0, "and no row of the action");

    const b = await begin(admin, ws);
    await checkAndCount(b.tx, ws, "captures_month", 1, now);
    await count(b.tx, ws, "captures_month", 2, now);
    await b.commit();
    assert.deepEqual(await inWs(admin, ws, (tx) => usage(tx, ws, month, "captures_month")), { value: 3, overage: 0 });
  } finally {
    await admin.end();
  }
});

test("CR1-R56.5: two concurrent actions cannot both take the last place under a hard month limit", { skip }, async () => {
  const admin = await openPool(undefined, 8);
  try {
    const ws = await workspaceWith(admin, { imports_month: { value: 2, mode: "hard" } });
    const now = new Date();
    const month = monthOf(now);
    await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "imports_month", 1, now));

    // A takes the last place and holds its transaction open; B must wait for it, then sees A's count.
    const a = await begin(admin, ws);
    assert.equal((await checkAndCount(a.tx, ws, "imports_month", 1, now)).outcome, "allow");
    const b = await begin(admin, ws);
    let bDone = false;
    const bDecision = checkAndCount(b.tx, ws, "imports_month", 1, now).finally(() => {
      bDone = true;
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(bDone, false, "B waits on A's row lock");
    await a.commit();
    const db = await bDecision;
    assert.deepEqual({ outcome: db.outcome, used: db.used, limit: db.limit, mode: db.mode }, { outcome: "refuse", used: 2, limit: 2, mode: "hard" });
    assert.equal(db.resetsAt?.toISOString(), new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString());
    await b.commit();
    assert.deepEqual(await inWs(admin, ws, (tx) => usage(tx, ws, month, "imports_month")), { value: 2, overage: 0 }, "a refusal writes nothing");

    // When the holder rolls back instead, the waiting action gets the place.
    const ws2 = await workspaceWith(admin, { imports_month: { value: 1, mode: "hard" } });
    const c = await begin(admin, ws2);
    assert.equal((await checkAndCount(c.tx, ws2, "imports_month", 1, now)).outcome, "allow");
    const d = await begin(admin, ws2);
    const dDecision = checkAndCount(d.tx, ws2, "imports_month", 1, now);
    await new Promise((r) => setTimeout(r, 200));
    await c.rollback();
    assert.equal((await dDecision).outcome, "allow");
    await d.commit();
    assert.equal((await inWs(admin, ws2, (tx) => checkAndCount(tx, ws2, "imports_month", 1, now))).outcome, "refuse");
    assert.deepEqual(await inWs(admin, ws2, (tx) => usage(tx, ws2, month, "imports_month")), { value: 1, overage: 0 });
  } finally {
    await admin.end();
  }
});

test("a standing hard limit (members) holds under two concurrent invites: the second counts the first's row", { skip }, async () => {
  const admin = await openPool(undefined, 8);
  try {
    const ws = await workspaceWith(admin, { members: { value: 2, mode: "hard" } });
    const now = new Date();
    const owner = String((await asRole(admin, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner') RETURNING id", [ws, randomUUID()]))).rows[0]?.id);
    const invite = (tx: TxClient) =>
      tx.query("INSERT INTO invites (workspace_id, email, role, invited_by, expires_at, created_at) VALUES ($1::uuid, $2, 'staff', $3::uuid, $4::timestamptz + interval '7 days', $4::timestamptz)", [
        ws,
        `staff.${randomUUID().slice(0, 8)}@example.com`,
        owner,
        now.toISOString(),
      ]);
    const a = await begin(admin, ws);
    assert.equal((await checkAndCount(a.tx, ws, "members", 1, now)).outcome, "allow");
    await invite(a.tx);
    const b = await begin(admin, ws);
    const bDecision = checkAndCount(b.tx, ws, "members", 1, now);
    await new Promise((r) => setTimeout(r, 200));
    await a.commit();
    const db = await bDecision;
    assert.deepEqual([db.outcome, db.used, db.limit], ["refuse", 2, 2], "the owner and the open invite fill both places");
    assert.equal(db.resetsAt, null);
    await b.rollback();
    assert.equal(await inWs(admin, ws, (tx) => level(tx, ws, "members", now)), 2);
    assert.deepEqual(await inWs(admin, ws, (tx) => monthUsage(tx, ws, monthOf(now))), {}, "a standing key writes no counter unless it passes a soft limit");
  } finally {
    await admin.end();
  }
});

test("CR1-R56.5: a soft limit allows and records the overage; a correction lowers it; standing and per-action overage keep the peak", { skip }, async () => {
  const admin = await openPool();
  try {
    const ws = await workspaceWith(admin, {
      captures_month: { value: 2, mode: "soft" },
      events_active: { value: 1, mode: "soft" },
      import_max_mb: { value: 20, mode: "soft" },
    });
    const now = new Date();
    const month = monthOf(now);
    const outcomes = [];
    for (let i = 0; i < 4; i++) outcomes.push((await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "captures_month", 1, now))).outcome);
    assert.deepEqual(outcomes, ["allow", "allow", "allow_with_overage", "allow_with_overage"]);
    assert.deepEqual(await inWs(admin, ws, (tx) => usage(tx, ws, month, "captures_month")), { value: 4, overage: 2 });
    const big = await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "captures_month", 3, now));
    assert.deepEqual([big.outcome, big.used, big.after, big.overage], ["allow_with_overage", 4, 7, 3]);
    assert.equal(await inWs(admin, ws, (tx) => count(tx, ws, "captures_month", -4, now)), 3);
    assert.deepEqual(await inWs(admin, ws, (tx) => usage(tx, ws, month, "captures_month")), { value: 3, overage: 1 });
    assert.equal(await inWs(admin, ws, (tx) => count(tx, ws, "captures_month", -10, now)), 0, "never below 0");

    // events_active: one event held; a second is over the soft limit of 1.
    await inWs(admin, ws, (tx) => tx.query("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Soft expo', 'expo')", [ws]));
    const ev = await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "events_active", 1, now));
    assert.deepEqual([ev.outcome, ev.used, ev.overage], ["allow_with_overage", 1, 1]);
    // A past event no longer counts.
    await inWs(admin, ws, (tx) => tx.query("INSERT INTO events (workspace_id, name, kind, ends_on) VALUES ($1::uuid, 'Old expo', 'expo', '2001-01-02')", [ws]));
    assert.equal(await inWs(admin, ws, (tx) => level(tx, ws, "events_active", now)), 1);

    const file = await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "import_max_mb", 34.2, now));
    assert.deepEqual([file.outcome, file.overage], ["allow_with_overage", 34.2 - 20]);
    await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "import_max_mb", 25, now));
    const all = await inWs(admin, ws, (tx) => monthUsage(tx, ws, month));
    assert.deepEqual(all.events_active, { value: 2, overage: 1 });
    assert.deepEqual(all.import_max_mb, { value: 35, overage: 15 }, "the largest file and its excess, in whole MB");
  } finally {
    await admin.end();
  }
});

test("no plan: nothing is limited but month keys are still counted; minute and day keys are not handled here", { skip }, async () => {
  const admin = await openPool();
  try {
    const ws = await workspaceWith(admin, null);
    const now = new Date();
    assert.equal(await inWs(admin, ws, (tx) => currentPlan(tx, ws)), null);
    assert.equal(await inWs(admin, ws, (tx) => planLimits(tx, ws)), null);
    const d = await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "imports_month", 500, now));
    assert.deepEqual([d.outcome, d.limit, d.mode, d.used, d.after], ["allow", null, null, 0, 500]);
    assert.equal((await inWs(admin, ws, (tx) => checkAndCount(tx, ws, "members", 1000, now))).outcome, "allow");
    assert.deepEqual(await inWs(admin, ws, (tx) => usage(tx, ws, monthOf(now), "imports_month")), { value: 500, overage: 0 });
    for (const key of ["mcp_calls_minute", "api_calls_minute", "ai_tokens_day"] as const) {
      await assert.rejects(inWs(admin, ws, (tx) => checkAndCount(tx, ws, key, 1, now)), /limiter|AI Gateway/, key);
    }
    await assert.rejects(inWs(admin, ws, (tx) => count(tx, ws, "members", 1, now)), /only month keys/);
    await assert.rejects(inWs(admin, ws, (tx) => checkAndCount(tx, ws, "imports_month", 1.5, now)), RangeError);
    await assert.rejects(inWs(admin, ws, (tx) => checkAndCount(tx, ws, "imports_month", 1, new Date(Number.NaN))), TypeError);
    // ai_tokens_day reads the AI Gateway's day row.
    await inWs(admin, ws, (tx) => tx.query("INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, ($2::timestamptz AT TIME ZONE 'UTC')::date, 1234)", [ws, now.toISOString()]));
    assert.equal(await inWs(admin, ws, (tx) => level(tx, ws, "ai_tokens_day", now)), 1234);
    assert.equal(await inWs(admin, ws, (tx) => level(tx, ws, "storage_mb", now)), 0);
    assert.equal(await inWs(admin, ws, (tx) => level(tx, ws, "mcp_keys", now)), 0);
  } finally {
    await admin.end();
  }
});

test("CR1-R56.8: a demo copy is given the published Demo plan in its own transaction, with the Addendum 16.12 limits", { skip }, async () => {
  const app = await openPool("ap_app");
  const admin = await openPool();
  try {
    const store = createPgDemoStore(createPgTx(app as unknown as PgPool).client, {
      query: (sql, params) => asRole(admin, "ap_web_login", null, (q) => q(sql, params as unknown[])) as never,
    });
    const s = await signInAsPersona(store, "booth_staff", { masterKey: MASTER });
    const ws = s.plan.workspace.id;
    const plan = await inWs(admin, ws, (tx) => currentPlan(tx, ws));
    const demo = PROPOSED_PLANS.find((p) => p.code === "demo");
    assert.ok(plan && demo);
    assert.deepEqual([plan.code, plan.name, plan.priceMonthlyInr, plan.priceYearlyInr, plan.assignedBy], ["demo", "Demo", null, null, null]);
    assert.deepEqual(plan.limits, demo.limits);
    const published = (await admin.query("SELECT id, version FROM plans WHERE code = 'demo' AND state = 'published' ORDER BY version DESC LIMIT 1")).rows[0];
    assert.deepEqual([plan.planId, plan.version], [published?.id, published?.version], "the newest published Demo version");

    // Idempotent for the copy; refused for a workspace that is not a demo copy, and outside the workspace's own scope.
    const again = await asRole(admin, "ap_app", ws, (q) => q("SELECT assign_demo_plan($1::uuid) AS id", [ws]));
    assert.equal(again.rows[0]?.id, plan.id);
    const real = await workspaceWith(admin, null);
    await assert.rejects(asRole(admin, "ap_app", real, (q) => q("SELECT assign_demo_plan($1::uuid)", [real])), hasCode("42501"));
    await assert.rejects(asRole(admin, "ap_app", real, (q) => q("SELECT assign_demo_plan($1::uuid)", [ws])), hasCode("42501"));
    assert.equal(await inWs(admin, real, (tx) => currentPlan(tx, real)), null);
  } finally {
    await app.end();
    await admin.end();
  }
});
