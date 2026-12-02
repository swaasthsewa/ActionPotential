// Migration 0029 against Postgres (CR-01 task 54.4, pulled forward from 61.1): CR1-R52.4, CR1-R52.5, CR1-R53.6, CR1-R55.3,
// CR1-R58.2, CR1-P5, CR1-P9 (the ap_ops grants). Skips unless AP_TEST_DATABASE_URL is set. Migration 0036 publishes the Demo
// plan (CR1-R56.8) and makes published versions immutable (CR1-R55.2), so a test plan gets its limits while a draft.
// The views show nothing while every plan is a draft; a published plan appears with its limits, newest version first; the
// Web role reads the two views and nothing else; only ap_ops writes the plan tables; the seed equals the page's fallback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asRole, hasCode, openPool, skip, type Pool } from "./pg-helpers.ts";
import { PROPOSED_CHARGES, PROPOSED_PLANS, pricingView } from "../../src/views/pricing.ts";
import { readPublishedPricing } from "../../src/views/pricing-store.ts";
import type { PgPool } from "../../src/platform/tenancy/pg-tx.ts";

const uniqueCode = (): string => `pgt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

/** Runs fn in a transaction that is always rolled back, as the test's (superuser) connection. */
async function rolledBack(pool: Pool, fn: (q: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await fn(c.query.bind(c));
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    c.release();
  }
}

test("the seed: Demo, Starter, Growth and Custom with no price (Demo published by 0036, the others drafts), and the six draft charges, equal to the page's fallback", { skip }, async () => {
  const pool = await openPool();
  try {
    const plans = (await pool.query("SELECT id, code, version, name, description, price_monthly_inr, price_yearly_inr, state, display_order FROM plans WHERE code IN ('demo', 'starter', 'growth', 'custom') AND version = 1 ORDER BY display_order")).rows;
    assert.deepEqual(plans.map((p) => [p.code, p.name, p.description]), PROPOSED_PLANS.map((p) => [p.code, p.name, p.description]));
    for (const p of plans) assert.deepEqual([p.state, p.price_monthly_inr, p.price_yearly_inr], [p.code === "demo" ? "published" : "draft", null, null], String(p.code));
    for (const proposed of PROPOSED_PLANS) {
      const id = plans.find((p) => p.code === proposed.code)?.id;
      const rows = (await pool.query("SELECT key, value, mode FROM plan_limits WHERE plan_id = $1::uuid ORDER BY key", [id])).rows;
      const stored = Object.fromEntries(rows.map((r) => [String(r.key), { value: Number(r.value), mode: String(r.mode) }]));
      assert.deepEqual(stored, Object.fromEntries(Object.entries(proposed.limits).sort(([a], [b]) => a.localeCompare(b))), proposed.code);
    }
    const charges = (await pool.query("SELECT code, name, description, kind, price_inr, state FROM service_charges WHERE code = ANY($1::text[])", [PROPOSED_CHARGES.map((c) => c.code)])).rows;
    assert.equal(charges.length, PROPOSED_CHARGES.length);
    for (const c of PROPOSED_CHARGES) {
      const row = charges.find((r) => r.code === c.code);
      assert.deepEqual(row, { code: c.code, name: c.name, description: c.description, kind: c.kind, price_inr: null, state: "draft" });
    }
  } finally {
    await pool.end();
  }
});

test("while every plan and charge is a draft, the views show nothing to the Web role", { skip }, async () => {
  const pool = await openPool();
  try {
    await rolledBack(pool, async (q) => {
      // Inside this rolled-back transaction, make sure nothing else is published (a published version can only be retired).
      await q("UPDATE plans SET state = 'retired' WHERE state = 'published'");
      await q("UPDATE service_charges SET state = 'draft' WHERE state = 'published'");
      await q("SET LOCAL ROLE ap_app");
      assert.deepEqual((await q("SELECT * FROM published_plans")).rows, []);
      assert.deepEqual((await q("SELECT * FROM published_service_charges")).rows, []);
    });
  } finally {
    await pool.end();
  }
});

test("a published plan appears with its limits, newest published version per code; the page shows it (store as ap_app)", { skip }, async () => {
  const admin = await openPool();
  const web = await openPool("ap_app");
  const code = uniqueCode();
  const charge = uniqueCode();
  try {
    await asRole(admin, "ap_ops", null, async (q) => {
      // Each version gets its limits while a draft and is then published (0036: a published version's limits are fixed).
      const ins = async (version: number, monthly: number | null): Promise<string> =>
        String(
          (
            await q(
              "INSERT INTO plans (code, version, name, description, price_monthly_inr, price_yearly_inr, features, display_order, state) VALUES ($1, $2, $3, 'A test plan.', $4, $5, $6::jsonb, 1, 'draft') RETURNING id",
              [code, version, `Test ${version}`, monthly, monthly === null ? null : monthly * 10, JSON.stringify([`Feature of version ${version}`])],
            )
          ).rows[0]?.id,
        );
      const publish = (id: string) => q("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [id]);
      const v1 = await ins(1, 999);
      await q("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'members', 1, 'hard')", [v1]);
      await publish(v1);
      const v2 = await ins(2, 1499);
      await q("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'members', 3, 'hard'), ($1::uuid, 'captures_month', 800, 'soft')", [v2]);
      await publish(v2);
      await ins(3, 1999);
      await q("INSERT INTO service_charges (code, name, description, kind, price_inr, state) VALUES ($1, 'Test kit', 'A test charge.', 'per_event', 2500, 'published')", [charge]);
    });

    const mine = (await asRole(admin, "ap_app", null, (q) => q("SELECT * FROM published_plans WHERE code = $1", [code]))).rows;
    assert.equal(mine.length, 1, "one row per code");
    assert.deepEqual([mine[0]?.version, mine[0]?.name, mine[0]?.price_monthly_inr, mine[0]?.price_yearly_inr], [2, "Test 2", 1499, 14990]);
    assert.deepEqual(mine[0]?.limits, { members: { value: 3, mode: "hard" }, captures_month: { value: 800, mode: "soft" } });
    assert.deepEqual(mine[0]?.features, ["Feature of version 2"]);

    // The page's own read: the store on a pool connected as ap_app, then the view model with yearly billing.
    const read = await readPublishedPricing(web as unknown as PgPool);
    const plan = read.plans.find((p) => p.code === code);
    assert.deepEqual(plan?.limits, { members: { value: 3, mode: "hard" }, captures_month: { value: 800, mode: "soft" } });
    assert.ok(read.charges.some((c) => c.code === charge && c.priceInr === 2500 && c.kind === "per_event"));
    assert.ok(!read.plans.some((p) => ["starter", "growth", "custom"].includes(p.code) && p.version === 1), "the seeded drafts stay hidden");
    assert.ok(read.plans.some((p) => p.code === "demo"), "the Demo plan is published (0036) for demo copies");
    assert.ok(!pricingView({ source: { ok: true, ...read }, billing: "monthly", contact: null, signupOpen: false }).plans.some((p) => p.code === "demo"), "and the page never lists it");
    const view = pricingView({ source: { ok: true, ...read }, billing: "yearly", contact: "sales@example.com", signupOpen: false });
    const card = view.plans.find((p) => p.code === code);
    assert.deepEqual(card?.price, { amount: "₹14,990", period: "a year", note: "Saves ₹2,998 against 12 monthly payments." });
    assert.equal(view.state, "published");

    // Retiring the newest version brings the older published one back; retiring both hides the plan.
    await asRole(admin, "ap_ops", null, (q) => q("UPDATE plans SET state = 'retired' WHERE code = $1 AND version = 2", [code]));
    const older = (await asRole(admin, "ap_app", null, (q) => q("SELECT version, limits FROM published_plans WHERE code = $1", [code]))).rows;
    assert.deepEqual(older, [{ version: 1, limits: { members: { value: 1, mode: "hard" } } }]);
    await asRole(admin, "ap_ops", null, (q) => q("UPDATE plans SET state = 'retired' WHERE code = $1", [code]));
    assert.deepEqual((await asRole(admin, "ap_app", null, (q) => q("SELECT * FROM published_plans WHERE code = $1", [code]))).rows, []);
  } finally {
    // Test rows only. The superuser removes them; no application role may delete from these tables. A published version's
    // limits are guarded by a trigger (0036), so the clean-up skips triggers for its own transaction (superuser only).
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("DELETE FROM plan_limits WHERE plan_id IN (SELECT id FROM plans WHERE code = $1)", [code]);
      await c.query("DELETE FROM plans WHERE code = $1", [code]);
      await c.query("DELETE FROM service_charges WHERE code = $1", [charge]);
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    await web.end();
    await admin.end();
  }
});

test("ap_app and ap_web_login read the two views only: they cannot read or write the plan tables", { skip }, async () => {
  const pool = await openPool();
  try {
    for (const role of ["ap_app", "ap_web_login"]) {
      const denied = async (sql: string, params: unknown[] = []): Promise<void> => {
        await assert.rejects(asRole(pool, role, null, (q) => q(sql, params)), hasCode("42501"), `${role}: ${sql}`);
      };
      await denied("INSERT INTO plans (code, version, name) VALUES ($1, 1, 'Sneaky')", [uniqueCode()]);
      await denied("SELECT * FROM plans");
      await denied("UPDATE plans SET price_monthly_inr = 1 WHERE code = 'starter'");
      await denied("SELECT * FROM plan_limits");
      await denied("INSERT INTO service_charges (code, name, kind) VALUES ($1, 'Sneaky', 'one_time')", [uniqueCode()]);
      await denied("SELECT * FROM unit_costs");
      await denied("INSERT INTO unit_costs (key, value, effective_from) VALUES ('fixed_monthly', 1, current_date)");
      await asRole(pool, role, null, (q) => q("SELECT count(*) FROM published_plans"));
      await asRole(pool, role, null, (q) => q("SELECT count(*) FROM published_service_charges"));
    }
    // PUBLIC has no grant, so a role that was not named, such as ap_definer, cannot read the views either.
    await assert.rejects(asRole(pool, "ap_definer", null, (q) => q("SELECT * FROM published_plans")), hasCode("42501"));
  } finally {
    await pool.end();
  }
});

test("ap_ops: NOLOGIN, no BYPASSRLS, writes the platform tables without DELETE, and has no grant on any workspace table (CR1-P9)", { skip }, async () => {
  const pool = await openPool();
  try {
    const role = (await pool.query("SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'ap_ops'")).rows[0];
    assert.deepEqual(role, { rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    await rolledBack(pool, async (q) => {
      await q("SET LOCAL ROLE ap_ops");
      const id = (await q("INSERT INTO plans (code, version, name) VALUES ($1, 1, 'Ops draft') RETURNING id", [uniqueCode()])).rows[0]?.id;
      await q("UPDATE plans SET price_monthly_inr = 100 WHERE id = $1::uuid", [id]);
      await q("INSERT INTO unit_costs (key, model, value, effective_from) VALUES ('ai_input_per_1k_tokens', 'model-a', 0.25, '2026-12-01')");
      await q("SAVEPOINT s");
      await assert.rejects(q("DELETE FROM plans WHERE id = $1::uuid", [id]), hasCode("42501"));
      await q("ROLLBACK TO SAVEPOINT s");
    });
    // No privilege of any kind on a table with a workspace_id, or on workspaces.
    const granted = (
      await pool.query(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') " +
          "AND (c.relname = 'workspaces' OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'workspace_id' AND NOT a.attisdropped)) " +
          "AND (has_table_privilege('ap_ops', c.oid, 'SELECT') OR has_table_privilege('ap_ops', c.oid, 'INSERT') OR has_table_privilege('ap_ops', c.oid, 'UPDATE') OR has_table_privilege('ap_ops', c.oid, 'DELETE'))",
      )
    ).rows;
    assert.deepEqual(granted, []);
  } finally {
    await pool.end();
  }
});

test("the table checks refuse bad rows: unknown limit keys, non-text features, a published charge with no price, a duplicate version", { skip }, async () => {
  const pool = await openPool();
  try {
    const code = uniqueCode();
    const fails = async (sql: string, params: unknown[], sqlstate: string): Promise<void> => {
      await rolledBack(pool, async (q) => {
        await q("SET LOCAL ROLE ap_ops");
        const id = (await q("INSERT INTO plans (code, version, name) VALUES ($1, 1, 'Checks') RETURNING id", [code])).rows[0]?.id;
        await assert.rejects(q(sql, [id, ...params]), hasCode(sqlstate), sql);
      });
    };
    await fails("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'seats', 1, 'hard')", [], "23514");
    await fails("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'members', 1, 'firm')", [], "23514");
    await fails("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'members', -1, 'hard')", [], "23514");
    await fails("UPDATE plans SET features = '[\"ok\", 2]'::jsonb WHERE id = $1::uuid", [], "23514");
    await fails("UPDATE plans SET price_monthly_inr = -5 WHERE id = $1::uuid", [], "23514");
    await fails("INSERT INTO plans (code, version, name) SELECT code, 1, 'Again' FROM plans WHERE id = $1::uuid", [], "23505");
    await fails("INSERT INTO service_charges (code, name, kind, state) SELECT $2, 'No price', 'one_time', 'published' WHERE $1::uuid IS NOT NULL", [uniqueCode()], "23514");
  } finally {
    await pool.end();
  }
});
