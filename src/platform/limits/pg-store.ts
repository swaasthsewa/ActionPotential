// Plan limits in Postgres (CR-01 task 63.1; CR1-R55.2, CR1-R56.1, CR1-R56.2, CR1-R56.5, CR1-P11; migration 0036).
// Every function runs on the caller's workspace transaction (`tx` from withWorkspace, role ap_app, forced RLS), so a count is
// written in the same transaction as the action it counts and goes away with it when that action rolls back (CR1-P11).
// Times come from the caller's Clock (`now(ctx)`), never from the system clock here.
//
//   currentPlan / planLimits   the workspace's plan version in use (workspace_plans, ended_at NULL) and its limits, as copied
//                              from the published version when it was assigned. No row: no plan, nothing limited.
//   usage / monthUsage         the usage_counters rows of a UTC month (value and overage).
//   level                      the figure a check compares for a key now: the month's counter, the AI Gateway's day row
//                              (ai_usage), or for standing keys a count of the workspace's rows.
//   count                      adds to a month key's counter, unchecked (a correction may be negative).
//   checkAndCount              checks one action against the plan and counts it, atomically:
//                                month keys   one INSERT ... ON CONFLICT DO UPDATE ... RETURNING on the counter row. For a hard
//                                             limit the update has a WHERE that keeps the count within the limit, so of two
//                                             concurrent actions only one can take the last place: the second waits on the
//                                             row lock and then sees the first one's count. For a soft limit the update adds
//                                             the part past the limit to overage.
//                                standing     a transaction-scoped advisory lock per workspace and key, then the count of rows.
//                                             Call it before inserting the new row, in the same transaction: a concurrent
//                                             action waits for the lock and then counts the committed row.
//                                per_action   import_max_mb: the action's own size against the limit.
//                              A soft overage of a standing or per-action key is recorded as the month's peak (value) and
//                              largest excess (overage). A refusal writes nothing.
//                              The minute keys are counted by the per-process limiters and ai_tokens_day by the AI Gateway's
//                              reserve on ai_usage (with dailyTokenCap), so checkAndCount refuses to handle them.
import type { TxClient } from "../tenancy/index.ts";
import { check, keyClass, limitFor, monthOf, monthStart, parsePlanLimits, resetAt, type LimitCheck, type LimitKey, type PlanLimits } from "./index.ts";

export interface WorkspacePlan {
  /** The workspace_plans row. */
  id: string;
  /** The plan version (plans.id). */
  planId: string;
  code: string;
  version: number;
  name: string;
  /** Whole rupees excluding GST, as the version had them; null when it has no price (Demo, Custom). */
  priceMonthlyInr: number | null;
  priceYearlyInr: number | null;
  limits: PlanLimits;
  startedAt: Date;
  /** The operator who assigned it, or null when the App did (a demo copy). */
  assignedBy: string | null;
}

export interface UsageRecord {
  value: number;
  overage: number;
}

export interface LimitDecision extends LimitCheck {
  key: LimitKey;
  /** When the count resets (resetAt), or null for standing and per-action keys. */
  resetsAt: Date | null;
}

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];
/** bigint and numeric arrive as strings; counts here stay far below 2^53. */
const num = (v: unknown): number => {
  const x = Number(v ?? 0);
  if (!Number.isFinite(x)) throw new Error("the database returned a number that is not finite");
  return x;
};
const intOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MIB = 1_048_576;

const checkWs = (ws: string): string => {
  if (!UUID.test(ws)) throw new TypeError("the workspace id must be a UUID");
  return ws;
};
const checkNow = (now: Date): Date => {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new TypeError("now must be a valid date from the Clock");
  return now;
};
const monthDate = (month: string): string => {
  if (!MONTH.test(month)) throw new TypeError("the month must be YYYY-MM");
  return `${month}-01`;
};

function planFrom(r: Row): WorkspacePlan {
  return {
    id: String(r.id),
    planId: String(r.plan_id),
    code: String(r.plan_code),
    version: num(r.plan_version),
    name: String(r.plan_name),
    priceMonthlyInr: intOrNull(r.price_monthly_inr),
    priceYearlyInr: intOrNull(r.price_yearly_inr),
    limits: parsePlanLimits(r.limits),
    startedAt: date(r.started_at),
    assignedBy: r.assigned_by === null || r.assigned_by === undefined ? null : String(r.assigned_by),
  };
}

/** The workspace's plan version in use, or null when it has none (CR1-R55.2: it keeps its version until another is assigned). */
export async function currentPlan(tx: TxClient, ws: string): Promise<WorkspacePlan | null> {
  const r = rowsOf(
    await tx.query(
      "SELECT id, plan_id, plan_code, plan_version, plan_name, price_monthly_inr, price_yearly_inr, limits, started_at, assigned_by " +
        "FROM workspace_plans WHERE workspace_id = $1::uuid AND ended_at IS NULL",
      [checkWs(ws)],
    ),
  )[0];
  return r ? planFrom(r) : null;
}

/** The limits of the workspace's plan version, or null when it has no plan (then nothing is limited). */
export async function planLimits(tx: TxClient, ws: string): Promise<PlanLimits | null> {
  return (await currentPlan(tx, ws))?.limits ?? null;
}

/** The usage_counters row of a UTC month ("YYYY-MM") and key; zero when there is none. */
export async function usage(tx: TxClient, ws: string, month: string, key: LimitKey): Promise<UsageRecord> {
  const r = rowsOf(
    await tx.query("SELECT value, overage FROM usage_counters WHERE workspace_id = $1::uuid AND month = $2::date AND key = $3", [checkWs(ws), monthDate(month), key]),
  )[0];
  return { value: num(r?.value), overage: num(r?.overage) };
}

/** Every usage_counters row of a UTC month ("YYYY-MM"), by key (the Plan and usage tab, the statement). */
export async function monthUsage(tx: TxClient, ws: string, month: string): Promise<Partial<Record<LimitKey, UsageRecord>>> {
  const rows = rowsOf(await tx.query("SELECT key, value, overage FROM usage_counters WHERE workspace_id = $1::uuid AND month = $2::date ORDER BY key", [checkWs(ws), monthDate(month)]));
  const out: Partial<Record<LimitKey, UsageRecord>> = {};
  for (const r of rows) out[String(r.key) as LimitKey] = { value: num(r.value), overage: num(r.overage) };
  return out;
}

const LEVEL_SQL: Partial<Record<LimitKey, string>> = {
  // Members in place now, and invites that can still be accepted (each takes a place when accepted).
  members:
    "SELECT (SELECT count(*) FROM members m WHERE m.workspace_id = $1::uuid AND m.removed_at IS NULL) + " +
    "(SELECT count(*) FROM invites i WHERE i.workspace_id = $1::uuid AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $2::timestamptz) AS n",
  // An Event is active until its end date (UTC day) has passed; one with no end date stays active.
  events_active:
    "SELECT count(*) AS n FROM events e WHERE e.workspace_id = $1::uuid AND (e.ends_on IS NULL OR e.ends_on >= ($2::timestamptz AT TIME ZONE 'UTC')::date)",
  mcp_keys: "SELECT count(*) AS n FROM public_tokens t WHERE t.workspace_id = $1::uuid AND t.kind = 'mcp_key' AND t.revoked_at IS NULL",
  // CR1-R57.2: the bytes of the workspace's source items (whole rows, as stored) and its card photos and voice recordings.
  // Imported files are read and dropped, so they hold no bytes here. A photo or recording kept in S3 (CR2-R37.1, migration
  // 0048) counts its size as S3 reported it. In MiB, rounded up.
  storage_mb:
    "SELECT ceil(((SELECT coalesce(sum(pg_column_size(s.*)), 0) FROM source_items s WHERE s.workspace_id = $1::uuid) + " +
    `(SELECT coalesce(sum(coalesce(octet_length(c.image), c.image_bytes, 0) + coalesce(octet_length(c.audio), c.audio_bytes, 0)), 0) FROM captures c WHERE c.workspace_id = $1::uuid))::numeric / ${MIB}) AS n`,
};

/**
 * The figure a check compares for `key` at `now`: the month's counter (month keys), the AI Gateway's tokens of the UTC day
 * (ai_tokens_day), or the count of the workspace's rows (standing keys). A per-action key has no level (0). Minute keys are
 * not stored, so they are refused.
 */
export async function level(tx: TxClient, ws: string, key: LimitKey, now: Date): Promise<number> {
  checkWs(ws);
  checkNow(now);
  const cls = keyClass(key);
  if (cls === "minute") throw new Error(`${key} is counted by the per-process limiter, not in the database`);
  if (cls === "per_action") return 0;
  if (cls === "month") return (await usage(tx, ws, monthOf(now), key)).value;
  if (cls === "day") {
    const r = rowsOf(await tx.query("SELECT tokens FROM ai_usage WHERE workspace_id = $1::uuid AND day = ($2::timestamptz AT TIME ZONE 'UTC')::date", [ws, now.toISOString()]))[0];
    return num(r?.tokens);
  }
  const sql = LEVEL_SQL[key];
  if (!sql) throw new Error(`no level is measured for ${key}`);
  const params = key === "members" || key === "events_active" ? [ws, now.toISOString()] : [ws];
  return num(rowsOf(await tx.query(sql, params))[0]?.n);
}

/**
 * Adds `n` to a month key's counter for the UTC month of `now`, in the caller's transaction, without a check (CR1-R56.2).
 * A negative `n` corrects an earlier count: the value never goes below 0, and the overage goes down first. Returns the new
 * value. Only month keys have a counter.
 */
export async function count(tx: TxClient, ws: string, key: LimitKey, n: number, now: Date): Promise<number> {
  checkWs(ws);
  checkNow(now);
  if (keyClass(key) !== "month") throw new Error(`${key} has no counter: only month keys are counted`);
  if (!Number.isSafeInteger(n)) throw new RangeError("a count must be a whole number");
  const r = rowsOf(
    await tx.query(
      "INSERT INTO usage_counters (workspace_id, month, key, value, overage, updated_at) VALUES ($1::uuid, $2::date, $3, GREATEST(0, $4::bigint), 0, $5::timestamptz) " +
        "ON CONFLICT (workspace_id, month, key) DO UPDATE SET value = GREATEST(0, usage_counters.value + $4::bigint), " +
        "overage = GREATEST(0, usage_counters.overage + LEAST(0, $4::bigint)), updated_at = EXCLUDED.updated_at RETURNING value",
      [ws, monthStart(now), key, n, now.toISOString()],
    ),
  )[0];
  return num(r?.value);
}

/** Records a soft overage of a standing or per-action key as the month's peak and largest excess. */
async function recordPeak(tx: TxClient, ws: string, key: LimitKey, now: Date, peak: number, excess: number): Promise<void> {
  await tx.query(
    "INSERT INTO usage_counters (workspace_id, month, key, value, overage, updated_at) VALUES ($1::uuid, $2::date, $3, $4::bigint, $5::bigint, $6::timestamptz) " +
      "ON CONFLICT (workspace_id, month, key) DO UPDATE SET value = GREATEST(usage_counters.value, EXCLUDED.value), " +
      "overage = GREATEST(usage_counters.overage, EXCLUDED.overage), updated_at = EXCLUDED.updated_at",
    [ws, monthStart(now), key, Math.ceil(peak), Math.ceil(excess), now.toISOString()],
  );
}

const decided = (key: LimitKey, now: Date, c: LimitCheck): LimitDecision => ({ ...c, key, resetsAt: resetAt(key, now) });

/**
 * Checks one action that adds `n` to `key` against the workspace's plan and counts it, in the caller's transaction (CR1-R56.5,
 * CR1-P11). allow and allow_with_overage have been counted (a soft overage recorded); refuse has written nothing, and the
 * caller must not do the action (refusalText gives the words). n is a whole number for month and standing keys other than
 * storage_mb; for storage_mb and import_max_mb it is megabytes and may have a fraction.
 */
export async function checkAndCount(tx: TxClient, ws: string, key: LimitKey, n: number, now: Date): Promise<LimitDecision> {
  checkWs(ws);
  checkNow(now);
  const cls = keyClass(key);
  if (cls === "minute") throw new Error(`${key} is counted by the per-process limiter, not in the database`);
  if (cls === "day") throw new Error("ai_tokens_day is counted by the AI Gateway's budget (ai_usage); cap it with dailyTokenCap");
  if (!Number.isFinite(n) || n < 0) throw new RangeError("an action adds 0 or more");
  const fractional = key === "storage_mb" || key === "import_max_mb";
  if (!fractional && !Number.isSafeInteger(n)) throw new RangeError(`${key} counts whole units`);
  const limit = limitFor(await planLimits(tx, ws), key);

  if (cls === "per_action") {
    const c = check({ limit, used: 0, adding: n });
    if (c.outcome === "allow_with_overage") await recordPeak(tx, ws, key, now, n, c.overage);
    return decided(key, now, c);
  }

  if (cls === "standing") {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`ap.limit:${ws}:${key}`]);
    const used = await level(tx, ws, key, now);
    const c = check({ limit, used, adding: n });
    if (c.outcome === "allow_with_overage" && limit) await recordPeak(tx, ws, key, now, c.after, c.after - limit.value);
    return decided(key, now, c);
  }

  // Month keys: the counter row.
  const month = monthStart(now);
  const at = now.toISOString();
  if (n === 0) return decided(key, now, check({ limit, used: await level(tx, ws, key, now), adding: 0 }));
  if (!limit) {
    const value = await count(tx, ws, key, n, now);
    return decided(key, now, check({ limit: null, used: value - n, adding: n }));
  }
  if (limit.mode === "hard") {
    const r = rowsOf(
      await tx.query(
        "INSERT INTO usage_counters (workspace_id, month, key, value, overage, updated_at) SELECT $1::uuid, $2::date, $3, $4::bigint, 0, $6::timestamptz WHERE $4::bigint <= $5::bigint " +
          "ON CONFLICT (workspace_id, month, key) DO UPDATE SET value = usage_counters.value + EXCLUDED.value, updated_at = EXCLUDED.updated_at " +
          "WHERE usage_counters.value + EXCLUDED.value <= $5::bigint RETURNING value",
        [ws, month, key, n, limit.value, at],
      ),
    )[0];
    if (r) return decided(key, now, check({ limit, used: num(r.value) - n, adding: n }));
    const used = await level(tx, ws, key, now);
    return decided(key, now, { outcome: "refuse", limit: limit.value, mode: "hard", used, adding: n, after: used + n, overage: 0 });
  }
  const r = rowsOf(
    await tx.query(
      "INSERT INTO usage_counters (workspace_id, month, key, value, overage, updated_at) VALUES ($1::uuid, $2::date, $3, $4::bigint, GREATEST(0, $4::bigint - $5::bigint), $6::timestamptz) " +
        "ON CONFLICT (workspace_id, month, key) DO UPDATE SET value = usage_counters.value + EXCLUDED.value, " +
        "overage = usage_counters.overage + GREATEST(0, usage_counters.value + EXCLUDED.value - $5::bigint) - GREATEST(0, usage_counters.value - $5::bigint), " +
        "updated_at = EXCLUDED.updated_at RETURNING value",
      [ws, month, key, n, limit.value, at],
    ),
  )[0];
  return decided(key, now, check({ limit, used: num(r?.value) - n, adding: n }));
}
