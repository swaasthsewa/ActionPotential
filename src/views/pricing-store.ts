// Reads the public pricing views for /pricing (CR-01 task 54.4; CR1-R52.4, CR1-P5). UNVERIFIED in a browser; covered by
// tests/unit/plans-pg.test.ts against Postgres.
// published_plans and published_service_charges are platform views with no workspace data (0029), so no workspace scope is
// set. The two reads share one READ ONLY transaction on one pooled connection: they see the same snapshot, and nothing on this
// path can write. The Web pool's role, ap_app, holds SELECT on these two views and no grant on the plan tables.
import type { PgPool } from "../platform/tenancy/pg-tx.ts";
import { chargeFromRow, planFromRow, type PublishedCharge, type PublishedPlan } from "./pricing.ts";

type Rows = { rows: Record<string, unknown>[] };

const PLANS_SQL =
  "SELECT code, version, name, description, price_monthly_inr, price_yearly_inr, features, display_order, limits FROM published_plans ORDER BY display_order, code";
const CHARGES_SQL = "SELECT code, name, description, kind, price_inr FROM published_service_charges ORDER BY name, code";

export async function readPublishedPricing(pool: PgPool): Promise<{ plans: PublishedPlan[]; charges: PublishedCharge[] }> {
  const conn = await pool.connect();
  let failure: unknown;
  try {
    await conn.query("BEGIN TRANSACTION READ ONLY");
    const plans = ((await conn.query(PLANS_SQL)) as Rows).rows.map(planFromRow);
    const charges = ((await conn.query(CHARGES_SQL)) as Rows).rows.map(chargeFromRow).filter((c): c is PublishedCharge => c !== null);
    await conn.query("COMMIT");
    return { plans, charges };
  } catch (e) {
    failure = e;
    await conn.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    conn.release(failure);
  }
}
