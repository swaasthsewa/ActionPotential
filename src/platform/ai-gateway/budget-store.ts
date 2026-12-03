// Daily token budget in Postgres (AC-R28.5). reserve() is one conditional upsert, so concurrent runs cannot overshoot by what they reserve (the gateway reserves input plus an output allowance).
// recordCall() adds each answered call to ai_usage_calls, per purpose and model (CR-A01, migration 0031).
// Plan limits (CR-01 task 63.2; CR1-R56.3, CR1-R56.5, CR1-P11): reserve() reads the workspace's plan once per Gateway call, in
// the same transaction as the reservation, and caps the day at dailyTokenCap(plan, AI_DAILY_TOKEN_BUDGET): a hard
// ai_tokens_day value lowers the global budget, never raises it. The same transaction counts the reserved tokens on the month's
// ai_tokens_month counter; a hard month limit that would be passed refuses the call and rolls the day's reservation back with
// it. adjust() moves the month counter by the same delta as the day, so the counter follows the tokens actually spent (a soft
// month limit records the overage; spent tokens are counted past a hard one, because they were spent). A workspace with no
// plan is capped by AI_DAILY_TOKEN_BUDGET alone, and its month is still counted.
// Typed refusals (CR2-R16.3, W1-J3): reserve() answers true, or a BudgetRefusal that names the limit that refused and when its
// count resets, read from the Clock: "daily" (AI_DAILY_TOKEN_BUDGET) and "plan_day" (a hard ai_tokens_day lower than it) at
// the next 00:00 UTC, "plan_month" (a hard ai_tokens_month) at 00:00 UTC on the first of the next month.
import { now as clockNow, type WorkspaceContext } from "../clock/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";
import { dailyTokenCap, limitFor, resetAt, type PlanLimits } from "../limits/index.ts";
import { checkAndCount, count as countUsage, planLimits } from "../limits/pg-store.ts";
import { countAlways } from "../limits/enforce.ts";
import type { BudgetRefusal, ReserveAnswer } from "./budget-contracts.ts";
import { UNKNOWN_MODEL, type AiCall, type BudgetStore } from "./index.ts";

/** Thrown inside reserve()'s transaction when the month limit refuses, so the day's reservation is rolled back too. */
class MonthRefused extends Error {
  readonly refusal: BudgetRefusal;
  constructor(refusal: BudgetRefusal) {
    super("ai_tokens_month refused");
    this.refusal = refusal;
  }
}

/** The UTC day of `at`, as ai_usage.day holds it. One call passes the same `at` to every method (CR2-R38.1, CR-A02). */
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

/** The Postgres budget store; reserve() answers `true | BudgetRefusal` (budget-contracts.ts). */
export type SqlBudgetStore = Omit<BudgetStore, "reserve"> & {
  reserve(ctx: WorkspaceContext, tokens: number, cap: number, at?: Date): Promise<ReserveAnswer>;
};

export interface SqlBudgetStoreOptions {
  /** The Clock; injectable for tests. Defaults to the clock module's now(ctx). */
  now?: (ctx: WorkspaceContext) => Date;
}

/**
 * Which day limit refused a reservation past `cap`: the plan's when its hard ai_tokens_day is lower than the global budget
 * (so it set the cap), otherwise the site's AI_DAILY_TOKEN_BUDGET. On a tie the site's budget is named, because a bigger plan
 * would not help.
 */
export function dayLimitThatRefused(limits: PlanLimits | null | undefined, cap: number): "daily" | "plan_day" {
  return dailyTokenCap(limits, cap) < cap ? "plan_day" : "daily";
}

export function createSqlBudgetStore(client: TxClient, opts: SqlBudgetStoreOptions = {}): SqlBudgetStore {
  const now = opts.now ?? clockNow;
  return {
    async reserve(ctx: WorkspaceContext, tokens: number, cap: number, given?: Date): Promise<ReserveAnswer> {
      const ws = ctx.workspaceId;
      const at = given ?? now(ctx);
      try {
        return await withWorkspace(client, ws, async (tx): Promise<ReserveAnswer> => {
          const limits = await planLimits(tx, ws);
          const r = await tx.query(
            "INSERT INTO ai_usage (workspace_id, day, tokens) SELECT $1::uuid, $4::date, $2::bigint WHERE $2::bigint <= $3::bigint " +
              "ON CONFLICT (workspace_id, day) DO UPDATE SET tokens = ai_usage.tokens + EXCLUDED.tokens " +
              "WHERE ai_usage.tokens + EXCLUDED.tokens <= $3::bigint RETURNING tokens",
            [ws, tokens, dailyTokenCap(limits, cap), dayOf(at)],
          );
          const reserved = Array.isArray((r as { rows?: unknown[] } | undefined)?.rows) && (r as { rows: unknown[] }).rows.length > 0;
          if (!reserved) return refusal(dayLimitThatRefused(limits, cap), at);
          const units = count(tokens);
          // With no month limit there is nothing to check, so the plan is not read a second time.
          if (!limitFor(limits, "ai_tokens_month")) await countUsage(tx, ws, "ai_tokens_month", units, at);
          else if ((await checkAndCount(tx, ws, "ai_tokens_month", units, at)).outcome === "refuse") throw new MonthRefused(refusal("plan_month", at));
          return true;
        });
      } catch (e) {
        if (e instanceof MonthRefused) return e.refusal;
        throw e;
      }
    },
    async adjust(ctx: WorkspaceContext, delta: number, given?: Date): Promise<void> {
      const at = given ?? now(ctx);
      await withWorkspace(client, ctx.workspaceId, async (tx) => {
        await tx.query(
          "INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, $3::date, GREATEST(0, $2::bigint)) " +
            "ON CONFLICT (workspace_id, day) DO UPDATE SET tokens = GREATEST(0, ai_usage.tokens + $2::bigint)",
          [ctx.workspaceId, delta, dayOf(at)],
        );
        const units = Number.isFinite(delta) ? Math.trunc(delta) : 0;
        if (units === 0) return;
        // A correction down, or more tokens with no month limit, is a plain count; past a limit the overage is recorded.
        if (units < 0 || !limitFor(await planLimits(tx, ctx.workspaceId), "ai_tokens_month")) await countUsage(tx, ctx.workspaceId, "ai_tokens_month", units, at);
        else await countAlways(tx, ctx.workspaceId, "ai_tokens_month", units, at);
      });
    },
    async recordCall(ctx: WorkspaceContext, call: AiCall, given?: Date): Promise<void> {
      // One upsert per answered call, on the same UTC day as the budget (CR-A01, migration 0031).
      const day = dayOf(given ?? now(ctx));
      await withWorkspace(client, ctx.workspaceId, (tx) =>
        tx.query(
          "INSERT INTO ai_usage_calls (workspace_id, day, purpose, model, input_tokens, output_tokens, calls) VALUES ($1::uuid, $6::date, $2, $3, $4::bigint, $5::bigint, 1) " +
            "ON CONFLICT (workspace_id, day, purpose, model) DO UPDATE SET input_tokens = ai_usage_calls.input_tokens + EXCLUDED.input_tokens, " +
            "output_tokens = ai_usage_calls.output_tokens + EXCLUDED.output_tokens, calls = ai_usage_calls.calls + 1",
          [ctx.workspaceId, call.purpose, modelId(call.model), count(call.inputTokens), count(call.outputTokens), day],
        ),
      );
    },
  };
}

/** A refusal by `limit`, with the reset time of its count after `at` (a day limit at the next 00:00 UTC, the month's on the 1st). */
function refusal(limit: BudgetRefusal["limit"], at: Date): BudgetRefusal {
  const resetsAt = resetAt(limit === "plan_month" ? "ai_tokens_month" : "ai_tokens_day", at);
  // resetAt answers null only for keys that never reset; both keys here are day and month keys.
  if (!resetsAt) throw new Error(`no reset time for ${limit}`);
  return { kind: "budget_refusal", limit, resetsAt };
}

/** A token count as the table holds it: a whole number, never negative. */
const count = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
/** The model column: 1 to 200 characters (migration 0031), "unknown" when the port named none. */
const modelId = (m: string): string => (m.trim() === "" ? UNKNOWN_MODEL : m.trim().slice(0, 200));
