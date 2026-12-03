// Database helpers for the plan limit specs only (CR-01 tasks 63.2 and 63.3; CR1-R56). Uses ADMIN_DATABASE_URL, which the e2e
// job sets (a throwaway service container), as pricing-db.ts does. assignTestPlan publishes a plan version with the given
// limits as an operator would through ap_ops (a draft, its limits, then published), and gives it to a workspace the way
// ops_assign_plan does (the current row closed, a new row with the version's limits copied), without an operator session.
// removeTestPlan takes the plan and its rows away again. The other helpers read or set the workspace's counters.
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";

export type Limits = Record<string, { value: number; mode: "hard" | "soft" }>;

export const LIMIT_KEYS = ["members", "events_active", "captures_month", "imports_month", "import_max_mb", "ai_tokens_day", "ai_tokens_month", "mcp_keys", "mcp_calls_minute", "api_calls_minute", "storage_mb"] as const;

/** Every limit key at 0 and hard (CR1-P10). */
export const everyLimitZeroHard = (): Limits => Object.fromEntries(LIMIT_KEYS.map((k) => [k, { value: 0, mode: "hard" as const }]));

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

/** Publishes a plan with `limits` and makes it the workspace's current plan. Returns the plan's code, for removeTestPlan. */
export async function assignTestPlan(workspaceId: string, limits: Limits): Promise<string> {
  const code = `e2e_lim_${randomBytes(5).toString("hex")}`;
  await withAdmin(async (c) => {
    const planId = await inTx(c, async () => {
      await c.query("SET LOCAL ROLE ap_ops");
      const id = ((await c.query("INSERT INTO plans (code, version, name, description, features, display_order, state) VALUES ($1, 1, 'E2E limits', 'A plan for the limits spec.', '[]'::jsonb, 9, 'draft') RETURNING id", [code])).rows[0] as { id: string }).id;
      for (const [key, l] of Object.entries(limits)) await c.query("INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, $2, $3, $4)", [id, key, l.value, l.mode]);
      await c.query("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [id]);
      return id;
    });
    await inTx(c, async () => {
      await c.query("UPDATE workspace_plans SET ended_at = now() WHERE workspace_id = $1::uuid AND ended_at IS NULL", [workspaceId]);
      await c.query(
        "INSERT INTO workspace_plans (workspace_id, plan_id, plan_code, plan_version, plan_name, limits) " +
          "SELECT $1::uuid, p.id, p.code, p.version, p.name, coalesce((SELECT jsonb_object_agg(l.key, jsonb_build_object('value', l.value, 'mode', l.mode)) FROM plan_limits l WHERE l.plan_id = p.id), '{}'::jsonb) " +
          "FROM plans p WHERE p.id = $2::uuid",
        [workspaceId, planId],
      );
    });
  });
  return code;
}

export async function removeTestPlan(code: string): Promise<void> {
  await withAdmin((c) =>
    inTx(c, async () => {
      await c.query("DELETE FROM workspace_plans WHERE plan_id IN (SELECT id FROM plans WHERE code = $1)", [code]);
      // A published version's limits are fixed (migration 0036); this cleanup skips that trigger for its own transaction.
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("DELETE FROM plan_limits WHERE plan_id IN (SELECT id FROM plans WHERE code = $1)", [code]);
      await c.query("DELETE FROM plans WHERE code = $1", [code]);
    }),
  );
}

/** The home workspace of a signed-up account. */
export async function workspaceOfEmail(email: string): Promise<string> {
  return withAdmin(async (c) => {
    const r = (await c.query("SELECT home_workspace_id AS ws FROM users WHERE email = $1", [email.toLowerCase()])).rows[0] as { ws: string } | undefined;
    if (!r) throw new Error(`no account for ${email}`);
    return r.ws;
  });
}

/** The workspace of a browser's session cookie (a demo copy's member signs in to the copy). */
export async function workspaceOfSession(cookie: string): Promise<string> {
  const hash = createHash("sha256").update(cookie, "utf8").digest("hex");
  return withAdmin(async (c) => {
    const r = (await c.query("SELECT u.home_workspace_id AS ws FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1", [hash])).rows[0] as { ws: string } | undefined;
    if (!r) throw new Error("no session for that cookie");
    return r.ws;
  });
}

/** Sets a month key's counter for the current UTC month, as if that many actions had been counted. */
export async function setUsage(workspaceId: string, key: string, value: number): Promise<void> {
  await withAdmin((c) =>
    c.query(
      "INSERT INTO usage_counters (workspace_id, month, key, value) VALUES ($1::uuid, date_trunc('month', now() AT TIME ZONE 'UTC')::date, $2, $3) " +
        "ON CONFLICT (workspace_id, month, key) DO UPDATE SET value = EXCLUDED.value, overage = 0",
      [workspaceId, key, value],
    ),
  );
}

export async function usageOf(workspaceId: string, key: string): Promise<{ value: number; overage: number }> {
  return withAdmin(async (c) => {
    const r = (await c.query("SELECT value, overage FROM usage_counters WHERE workspace_id = $1::uuid AND month = date_trunc('month', now() AT TIME ZONE 'UTC')::date AND key = $2", [workspaceId, key])).rows[0] as
      | { value: string; overage: string }
      | undefined;
    return { value: Number(r?.value ?? 0), overage: Number(r?.overage ?? 0) };
  });
}

/** The code of the workspace's current plan, or null. */
export async function currentPlanCode(workspaceId: string): Promise<string | null> {
  return withAdmin(async (c) => ((await c.query("SELECT plan_code FROM workspace_plans WHERE workspace_id = $1::uuid AND ended_at IS NULL", [workspaceId])).rows[0] as { plan_code: string } | undefined)?.plan_code ?? null);
}

/** How many rows a workspace has in a table (a fixed table name from the spec). */
export async function rowsIn(table: "invites" | "workspaces", workspaceId: string): Promise<number> {
  return withAdmin(async (c) => Number(((await c.query(`SELECT count(*) AS n FROM ${table === "invites" ? "invites WHERE workspace_id" : "workspaces WHERE id"} = $1::uuid`, [workspaceId])).rows[0] as { n: string }).n));
}

/** Live demo copies made since `since`, for the judge spec's copy count. */
export async function demoCopiesSince(since: Date): Promise<number> {
  return withAdmin(async (c) => Number(((await c.query("SELECT count(*) AS n FROM workspaces WHERE demo_expires_at IS NOT NULL AND created_at >= $1::timestamptz", [since.toISOString()])).rows[0] as { n: string }).n));
}

/** The next month's name in English, as the notices and refusals say it ("The count resets on 1 January"). */
export function nextMonthName(): string {
  const d = new Date();
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long" }).format(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
}
