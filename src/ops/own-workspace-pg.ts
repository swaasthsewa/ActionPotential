// The Web process's reads and writes of a workspace's own identifiers and Go live status (CR-02 tasks W2-J5 and W2-J6;
// CR2-R30.2, CR2-R30.3). Every call is one workspace transaction on the caller's client (the Web's createPgTx client, role
// ap_app, forced RLS), never the ops pool. Tables of migration 0040: workspace_own_identifiers (ap_app reads, inserts and
// deletes) and go_live_events (ap_app reads; only ops_set_live writes). Each owner change writes its audit row in the same
// transaction; the audit row keeps the kind and the value's length, never the value.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { OwnIdentifiers } from "./contracts.ts";
import type { GoLiveFacts } from "./go-live.ts";
import { groupOwn, isOwnKind, OWN_MAX_PER_KIND, type AddOwnResult, type OwnIdentifierRow, type OwnKind, type RemoveOwnResult } from "./own-identifiers.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The newest Go live or Return to sandbox of the workspace. */
export interface GoLiveEventRecord {
  action: "live" | "sandbox";
  reason: string;
  at: string;
}

export interface OwnWorkspaceStore {
  /** Every own identifier, by kind then oldest first. */
  listOwn(ws: string): Promise<OwnIdentifierRow[]>;
  ownIdentifiers(ws: string): Promise<OwnIdentifiers>;
  /** `value` is already normalised by parseOwnValue. */
  addOwn(ws: string, actor: string, kind: OwnKind, value: string): Promise<AddOwnResult>;
  removeOwn(ws: string, actor: string, id: string): Promise<RemoveOwnResult>;
  /** Null when the workspace row cannot be read. */
  goLiveFacts(ws: string): Promise<GoLiveFacts | null>;
  lastGoLiveEvent(ws: string): Promise<GoLiveEventRecord | null>;
}

async function contextOf(tx: TxClient, ws: string): Promise<WorkspaceContext> {
  const r = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
  return { workspaceId: ws, clockOffsetDays: Number(r?.clock_offset_days ?? 0) };
}

const LIST_SQL =
  "SELECT id, kind, value_normalised, created_at FROM workspace_own_identifiers WHERE workspace_id = $1::uuid " +
  "ORDER BY array_position(ARRAY['phone', 'email', 'gstin', 'sku'], kind), created_at, id";

export function createPgOwnWorkspaceStore(client: TxClient): OwnWorkspaceStore {
  const listOwn = (ws: string): Promise<OwnIdentifierRow[]> =>
    withWorkspace(client, ws, async (tx) =>
      rowsOf(await tx.query(LIST_SQL, [ws])).flatMap((r) => {
        const kind = r.kind;
        return isOwnKind(kind) ? [{ id: String(r.id), kind, value: String(r.value_normalised), createdAt: iso(r.created_at) }] : [];
      }),
    );

  return {
    listOwn,

    ownIdentifiers: async (ws) => groupOwn(await listOwn(ws)),

    addOwn: (ws, actor, kind, value) =>
      withWorkspace(client, ws, async (tx): Promise<AddOwnResult> => {
        // One add per workspace and kind at a time, so two posts cannot both pass the count.
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('own_identifiers:' || $1::uuid::text || ':' || $2, 0))", [ws, kind]);
        const n = Number(rowsOf(await tx.query("SELECT count(*)::int AS n FROM workspace_own_identifiers WHERE workspace_id = $1::uuid AND kind = $2", [ws, kind]))[0]?.n ?? 0);
        if (n >= OWN_MAX_PER_KIND) return { ok: false, code: "too_many" };
        const id = rowsOf(
          await tx.query(
            "INSERT INTO workspace_own_identifiers (workspace_id, kind, value_normalised) VALUES ($1::uuid, $2, $3) ON CONFLICT (workspace_id, kind, value_normalised) DO NOTHING RETURNING id",
            [ws, kind, value],
          ),
        )[0]?.id;
        if (typeof id !== "string") return { ok: false, code: "duplicate" };
        await recordAudit(tx, await contextOf(tx, ws), {
          actor,
          action: "own_identifier.add",
          entity: "own_identifier",
          entityId: id,
          after: { kind, length: value.length },
        });
        return { ok: true, id };
      }),

    removeOwn: (ws, actor, id) =>
      withWorkspace(client, ws, async (tx): Promise<RemoveOwnResult> => {
        if (!UUID.test(id)) return { ok: false, code: "not_found" };
        const r = rowsOf(await tx.query("DELETE FROM workspace_own_identifiers WHERE workspace_id = $1::uuid AND id = $2::uuid RETURNING kind, value_normalised", [ws, id]))[0];
        if (!r) return { ok: false, code: "not_found" };
        await recordAudit(tx, await contextOf(tx, ws), {
          actor,
          action: "own_identifier.remove",
          entity: "own_identifier",
          entityId: id,
          before: { kind: String(r.kind), length: String(r.value_normalised).length },
        });
        return { ok: true };
      }),

    goLiveFacts: (ws) =>
      withWorkspace(client, ws, async (tx): Promise<GoLiveFacts | null> => {
        const r = rowsOf(
          await tx.query(
            "SELECT w.sandbox, w.demo_expires_at IS NOT NULL AS demo, w.live_since, nullif(btrim(coalesce(w.grievance_contact, '')), '') IS NOT NULL AS grievance_set, " +
              "(SELECT p.plan_code FROM workspace_plans p WHERE p.workspace_id = w.id AND p.ended_at IS NULL LIMIT 1) AS plan_code " +
              "FROM workspaces w WHERE w.id = $1::uuid",
            [ws],
          ),
        )[0];
        if (!r) return null;
        return {
          sandbox: r.sandbox === true,
          demo: r.demo === true,
          liveSince: r.live_since == null ? null : iso(r.live_since),
          grievanceContactSet: r.grievance_set === true,
          planCode: r.plan_code == null ? null : String(r.plan_code),
        };
      }),

    lastGoLiveEvent: (ws) =>
      withWorkspace(client, ws, async (tx): Promise<GoLiveEventRecord | null> => {
        const r = rowsOf(await tx.query("SELECT action, reason, at FROM go_live_events WHERE workspace_id = $1::uuid ORDER BY at DESC, id DESC LIMIT 1", [ws]))[0];
        if (!r) return null;
        return { action: r.action === "live" ? "live" : "sandbox", reason: String(r.reason), at: iso(r.at) };
      }),
  };
}
