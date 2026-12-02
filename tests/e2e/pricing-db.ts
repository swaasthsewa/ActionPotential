// Test plan for the /pricing spec only (CR-01 task 54.4; CR1-R52.4). Uses ADMIN_DATABASE_URL, which the e2e job sets (a
// throwaway service container), as db.ts does. publishTestPlan writes one published plan with limits, as an operator would
// through ap_ops (SET LOCAL ROLE), and removeTestPlan deletes it again, which only the admin connection may do. Since migration
// 0036 a published version's limits are fixed (CR1-R55.2): the plan gets its limits as a draft and is then published, and the
// removal skips that trigger for its own transaction. 0036 also publishes the Demo plan, which /pricing never lists.
import { randomBytes } from "node:crypto";
import pg from "pg";

export interface TestPlan {
  code: string;
  name: string;
  monthly: number;
  yearly: number;
}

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

/** Publishes a plan with a unique code: ₹1,499 a month, ₹14,990 a year, two members (hard) and 800 captures (soft). */
export async function publishTestPlan(): Promise<TestPlan> {
  const code = `e2e_${randomBytes(5).toString("hex")}`;
  const plan: TestPlan = { code, name: `E2E Plan ${code.slice(4, 8)}`, monthly: 1499, yearly: 14990 };
  await withAdmin(async (c) => {
    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL ROLE ap_ops");
      const id = (
        await c.query(
          "INSERT INTO plans (code, version, name, description, price_monthly_inr, price_yearly_inr, features, display_order, state) VALUES ($1, 1, $2, 'A plan published by the e2e spec.', $3, $4, $5::jsonb, 1, 'draft') RETURNING id",
          [plan.code, plan.name, plan.monthly, plan.yearly, JSON.stringify(["Expo Mode capture with an offline queue"])],
        )
      ).rows[0] as { id: string };
      await c.query("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, 'members', 2, 'hard'), ($1::uuid, 'captures_month', 800, 'soft')", [id.id]);
      await c.query("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [id.id]);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
  });
  return plan;
}

export async function removeTestPlan(code: string): Promise<void> {
  await withAdmin(async (c) => {
    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("DELETE FROM plan_limits WHERE plan_id IN (SELECT id FROM plans WHERE code = $1)", [code]);
      await c.query("DELETE FROM plans WHERE code = $1", [code]);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
  });
}

/** How many plans /pricing could list right now (another spec's test plan would change it). The Demo plan is never listed. */
export async function publishedPlanCount(): Promise<number> {
  return withAdmin(async (c) => Number(((await c.query("SELECT count(*) AS n FROM published_plans WHERE code <> 'demo'")).rows[0] as { n: string }).n));
}
