// Daily token budget in Postgres (AC-R28.5). reserve() is one conditional upsert, so concurrent runs cannot overshoot by what they reserve (the gateway reserves input plus an output allowance).
import type { WorkspaceContext } from "../clock/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";
import type { BudgetStore } from "./index.ts";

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
  };
}
