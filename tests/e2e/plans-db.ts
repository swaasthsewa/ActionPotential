// Database helpers for the phase M console specs only (tests/e2e/ops-plans.spec.ts and plan-usage.spec.ts; CR-01 tasks 62 to
// 65). Uses ADMIN_DATABASE_URL, which the e2e job sets (a throwaway service container), as limits-db.ts and pricing-db.ts do.
//   * opsWriteCount: the operator's ops_audit rows that are not sign-in or sign-out rows, so a spec can check that each write
//     adds exactly one (CR1-P12).
//   * assignPricedPlan publishes a plan with a price and limits as an operator would through ap_ops (a draft, its limits, then
//     published) and gives it to a workspace as ops_assign_plan does, without an operator session.
//   * removeConsoleData takes the spec's plans, service charges and their workspace rows away again, so /pricing and the other
//     specs see the catalogue as before. ops_audit and audit_log rows stay (append-only).
//   * withUnitCostLock runs the unit cost step of one test at a time across workers and viewports: a unit cost changes every
//     workspace's estimate, so two tests entering rates at once could hide each other's change. The lock is a session advisory
//     lock on its own connection, released when the step ends.
import { randomBytes } from "node:crypto";
import pg from "pg";

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function inTx<T>(c: pg.Client, fn: () => Promise<T>): Promise<T> {
  await c.query("BEGIN");
  try {
    const r = await fn();
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  }
}

export const uniqueHex = (bytes = 4): string => randomBytes(bytes).toString("hex");

/** The operator's ops_audit rows other than its sign-in and sign-out rows. */
export async function opsWriteCount(email: string): Promise<number> {
  return withAdmin(async (c) =>
    Number(
      ((await c.query("SELECT count(*)::int AS n FROM ops_audit a JOIN operators o ON o.id = a.operator_id WHERE o.email = $1 AND a.target_kind <> 'ops_session'", [email])).rows[0] as { n: number })
        .n,
    ),
  );
}

export type Limits = Record<string, { value: number; mode: "hard" | "soft" }>;

/** A unique plan code for a spec's own plan. */
export const testPlanCode = (prefix: string): string => `${prefix}_${uniqueHex(5)}`;

/** Publishes a plan `code` (new) with a monthly price and limits and makes it the workspace's current plan. */
export async function assignPricedPlan(workspaceId: string, opts: { code: string; name: string; priceMonthlyInr: number; limits: Limits }): Promise<void> {
  const code = opts.code;
  await withAdmin(async (c) => {
    const planId = await inTx(c, async () => {
      await c.query("SET LOCAL ROLE ap_ops");
      const id = (
        (
          await c.query(
            "INSERT INTO plans (code, version, name, description, price_monthly_inr, features, display_order, state) VALUES ($1, 1, $2, 'A plan for the plan and usage spec.', $3, '[]'::jsonb, 9, 'draft') RETURNING id",
            [code, opts.name, opts.priceMonthlyInr],
          )
        ).rows[0] as { id: string }
      ).id;
      for (const [key, l] of Object.entries(opts.limits)) await c.query("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, $2, $3, $4)", [id, key, l.value, l.mode]);
      await c.query("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [id]);
      return id;
    });
    await inTx(c, async () => {
      await c.query("UPDATE workspace_plans SET ended_at = now() WHERE workspace_id = $1::uuid AND ended_at IS NULL", [workspaceId]);
      await c.query(
        "INSERT INTO workspace_plans (workspace_id, plan_id, plan_code, plan_version, plan_name, price_monthly_inr, limits) " +
          "SELECT $1::uuid, p.id, p.code, p.version, p.name, p.price_monthly_inr, coalesce((SELECT jsonb_object_agg(l.key, jsonb_build_object('value', l.value, 'mode', l.mode)) FROM plan_limits l WHERE l.plan_id = p.id), '{}'::jsonb) " +
          "FROM plans p WHERE p.id = $2::uuid",
        [workspaceId, planId],
      );
    });
  });
}

/** Removes the spec's plans and service charges with every workspace row that points at them. */
export async function removeConsoleData(opts: { planCodes?: readonly string[]; chargeCodes?: readonly string[] }): Promise<void> {
  const plans = [...(opts.planCodes ?? [])];
  const charges = [...(opts.chargeCodes ?? [])];
  if (plans.length === 0 && charges.length === 0) return;
  await withAdmin((c) =>
    inTx(c, async () => {
      await c.query("DELETE FROM workspace_charges WHERE code = ANY($1::text[])", [charges]);
      await c.query("DELETE FROM service_charges WHERE code = ANY($1::text[])", [charges]);
      await c.query("DELETE FROM workspace_plans WHERE plan_id IN (SELECT id FROM plans WHERE code = ANY($1::text[]))", [plans]);
      // A published version's limits are fixed (migration 0036); this cleanup skips that trigger for its own transaction.
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("DELETE FROM plan_limits WHERE plan_id IN (SELECT id FROM plans WHERE code = ANY($1::text[]))", [plans]);
      await c.query("DELETE FROM plans WHERE code = ANY($1::text[])", [plans]);
    }),
  );
}

/** Deletes one unit cost row (rates are never edited in the console; only the spec's cleanup removes one). */
export async function removeUnitCost(key: string, model: string | null, effectiveFrom: string): Promise<void> {
  await withAdmin((c) => c.query("DELETE FROM unit_costs WHERE key = $1 AND model IS NOT DISTINCT FROM $2 AND effective_from = $3::date", [key, model, effectiveFrom]));
}

const UNIT_COST_LOCK = 7_301_165; // any fixed number shared by the specs that enter unit costs

/** Runs `fn` while holding the unit cost lock (see the header). */
export async function withUnitCostLock<T>(fn: () => Promise<T>): Promise<T> {
  return withAdmin(async (c) => {
    await c.query("SELECT pg_advisory_lock($1)", [UNIT_COST_LOCK]);
    try {
      return await fn();
    } finally {
      await c.query("SELECT pg_advisory_unlock($1)", [UNIT_COST_LOCK]);
    }
  });
}

/** The last UTC day of the current month, YYYY-MM-DD: a rate entered for it is the one in force for the whole month. */
export function lastDayOfThisMonth(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}
