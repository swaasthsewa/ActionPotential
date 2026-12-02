// Daily token budget in Postgres (AC-R28.5). reserve() is one conditional upsert, so concurrent runs cannot overshoot by what they reserve (the gateway reserves input plus an output allowance).
// recordCall() adds each answered call to ai_usage_calls, per purpose and model (CR-A01, migration 0031).
import type { WorkspaceContext } from "../clock/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";
import { UNKNOWN_MODEL, type AiCall, type BudgetStore } from "./index.ts";

const DAY = "(now() AT TIME ZONE 'utc')::date";

export function createSqlBudgetStore(client: TxClient): BudgetStore {
  return {
    async reserve(ctx: WorkspaceContext, tokens: number, cap: number): Promise<boolean> {
      const r = await withWorkspace(client, ctx.workspaceId, (tx) =>
        tx.query(
          `INSERT INTO ai_usage (workspace_id, day, tokens) SELECT $1::uuid, ${DAY}, $2::bigint WHERE $2::bigint <= $3::bigint ` +
            "ON CONFLICT (workspace_id, day) DO UPDATE SET tokens = ai_usage.tokens + EXCLUDED.tokens " +
            "WHERE ai_usage.tokens + EXCLUDED.tokens <= $3::bigint RETURNING tokens",
          [ctx.workspaceId, tokens, cap],
        ),
      );
      return Array.isArray((r as { rows?: unknown[] } | undefined)?.rows) && (r as { rows: unknown[] }).rows.length > 0;
    },
    async adjust(ctx: WorkspaceContext, delta: number): Promise<void> {
      await withWorkspace(client, ctx.workspaceId, (tx) =>
        tx.query(
          `INSERT INTO ai_usage (workspace_id, day, tokens) VALUES ($1::uuid, ${DAY}, GREATEST(0, $2::bigint)) ` +
            "ON CONFLICT (workspace_id, day) DO UPDATE SET tokens = GREATEST(0, ai_usage.tokens + $2::bigint)",
          [ctx.workspaceId, delta],
        ),
      );
    },
    async recordCall(ctx: WorkspaceContext, call: AiCall): Promise<void> {
      // One upsert per answered call, on the same UTC day as the budget (CR-A01, migration 0031).
      await withWorkspace(client, ctx.workspaceId, (tx) =>
        tx.query(
          `INSERT INTO ai_usage_calls (workspace_id, day, purpose, model, input_tokens, output_tokens, calls) VALUES ($1::uuid, ${DAY}, $2, $3, $4::bigint, $5::bigint, 1) ` +
            "ON CONFLICT (workspace_id, day, purpose, model) DO UPDATE SET input_tokens = ai_usage_calls.input_tokens + EXCLUDED.input_tokens, " +
            "output_tokens = ai_usage_calls.output_tokens + EXCLUDED.output_tokens, calls = ai_usage_calls.calls + 1",
          [ctx.workspaceId, call.purpose, modelId(call.model), count(call.inputTokens), count(call.outputTokens)],
        ),
      );
    },
  };
}

/** A token count as the table holds it: a whole number, never negative. */
const count = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
/** The model column: 1 to 200 characters (migration 0031), "unknown" when the port named none. */
const modelId = (m: string): string => (m.trim() === "" ? UNKNOWN_MODEL : m.trim().slice(0, 200));
