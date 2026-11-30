// Postgres store for the MCP_Key. UNVERIFIED: written without a database. The key hash lives in public_tokens (migration 0016).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { McpKeyStore } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** `client` for resolve must not be inside a workspace transaction: the lookup is how the workspace is found. */
export function createPgMcpKeyStore(client: TxClient): McpKeyStore {
  return {
    replace: (ws, actor, hash) =>
      withWorkspace(client, ws, async (tx) => {
        const old = rowsOf(await tx.query("DELETE FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key' RETURNING id", [ws]));
        await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid)", [ws, hash]);
        const offset = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
        const ctx: WorkspaceContext = { workspaceId: ws, clockOffsetDays: Number(offset?.clock_offset_days ?? 0) };
        // The audit row records that a key was made and whether one was replaced, never the key or its hash.
        await recordAudit(tx, ctx, { actor, action: "mcp_key.create", entity: "workspace", entityId: ws, after: { created: true, replaced: old.length > 0 } });
        return { replaced: old.length > 0 };
      }),
    async resolve(hash) {
      const row = rowsOf(await client.query("SELECT workspace_id FROM resolve_public_token($1::bytea, 'mcp_key')", [hash]))[0];
      return row ? { workspaceId: String(row.workspace_id) } : null;
    },
  };
}
