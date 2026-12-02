// Postgres store for the MCP_Key. The key hash lives in public_tokens (migration 0016); revoke sets revoked_at (migration 0027).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { McpKeyAdminStore, McpKeyRecord, McpKeyStore } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

/** The Integrations tab lists at most this many keys (the active one and the newest revoked ones). */
export const MCP_KEY_LIST_LIMIT = 20;

async function contextOf(tx: TxClient, ws: string): Promise<WorkspaceContext> {
  const offset = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
  return { workspaceId: ws, clockOffsetDays: Number(offset?.clock_offset_days ?? 0) };
}

/** `client` for resolve and revoked must not be inside a workspace transaction: the lookup is how the workspace is found. */
export function createPgMcpKeyStore(client: TxClient): McpKeyStore & McpKeyAdminStore {
  return {
    replace: (ws, actor, hash) =>
      withWorkspace(client, ws, async (tx) => {
        // Only the active key is replaced; revoked rows stay so the MCP_Server can still say a revoked key was revoked.
        const old = rowsOf(await tx.query("DELETE FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key' AND revoked_at IS NULL RETURNING id", [ws]));
        await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'mcp_key', $1::uuid)", [ws, hash]);
        const ctx = await contextOf(tx, ws);
        // The audit row records that a key was made and whether one was replaced, never the key or its hash.
        await recordAudit(tx, ctx, { actor, action: "mcp_key.create", entity: "workspace", entityId: ws, after: { created: true, replaced: old.length > 0 } });
        return { replaced: old.length > 0 };
      }),
    async resolve(hash) {
      const row = rowsOf(await client.query("SELECT workspace_id FROM resolve_public_token($1::bytea, 'mcp_key')", [hash]))[0];
      return row ? { workspaceId: String(row.workspace_id) } : null;
    },
    async revoked(hash) {
      // mcp_key_revoked (0027) answers true or false only, so this lookup learns nothing about the workspace.
      const row = rowsOf(await client.query("SELECT mcp_key_revoked($1::bytea) AS revoked", [hash]))[0];
      return row?.revoked === true;
    },
    list: (ws) =>
      withWorkspace(client, ws, async (tx): Promise<McpKeyRecord[]> =>
        rowsOf(
          await tx.query(
            "SELECT id, created_at, revoked_at FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key' " +
              "ORDER BY (revoked_at IS NULL) DESC, created_at DESC, id DESC LIMIT $2",
            [ws, MCP_KEY_LIST_LIMIT],
          ),
        ).map((r) => ({ id: String(r.id), createdAt: iso(r.created_at), revokedAt: r.revoked_at == null ? null : iso(r.revoked_at) })),
      ),
    revoke: (ws, actor, keyId) =>
      withWorkspace(client, ws, async (tx) => {
        const done = rowsOf(
          await tx.query(
            "UPDATE public_tokens SET revoked_at = now() WHERE id = $2::uuid AND workspace_id = $1::uuid AND kind = 'mcp_key' AND revoked_at IS NULL RETURNING id",
            [ws, keyId],
          ),
        );
        if (done.length === 0) return { revoked: false };
        const ctx = await contextOf(tx, ws);
        // CR1-R51.3: one audit row for the change, naming the key row only (never the key or its hash).
        await recordAudit(tx, ctx, { actor, action: "mcp_key.revoke", entity: "mcp_key", entityId: keyId, before: { revoked: false }, after: { revoked: true } });
        return { revoked: true };
      }),
  };
}
