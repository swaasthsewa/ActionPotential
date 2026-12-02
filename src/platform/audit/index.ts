// Audit_Log (AC-R33.9, AC-R26.2): one append-only row per change, personal fields masked, corrections are new rows.
import { now, type WorkspaceContext } from "../clock/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";

const PERSONAL_KEY =
  /^(email|phone|mobile|name|full_?name|display_?name|first_?name|last_?name|value|value_?normalised|value_?normalized|address|contact|guardian|body|text|note|notes|quote|dob|date_of_birth)$/i;
const SECRET_KEY = /(key|secret|token|password|authorization|cookie|signature|seed|pepper)/i;
const SAFE_KEY = /^(idempotency_?key|(signing_?)?key_?id)$/i;
const MASK = "[masked]";

/** Recursively replaces personal and secret fields with a fixed marker. Never mutates the input. */
export function maskPersonal(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth > 8) return MASK;
  if (Array.isArray(value)) return value.map((v) => maskPersonal(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = PERSONAL_KEY.test(k) || (SECRET_KEY.test(k) && !SAFE_KEY.test(k)) ? MASK : maskPersonal(v, depth + 1);
  }
  return out;
}

export interface AuditEntry {
  actor: string;
  action: string;
  entity: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  requestId?: string;
}

/** Inserts one audit_log row (columns per migration 0003). Call inside withWorkspace so RLS applies. */
export async function recordAudit(client: TxClient, ctx: WorkspaceContext, entry: AuditEntry, system?: () => Date): Promise<void> {
  const at = now(ctx, system);
  await client.query(
    "INSERT INTO audit_log (workspace_id, created_at, actor, action, entity, entity_id, before, after, request_id) " +
      "VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)",
    [
      ctx.workspaceId,
      at.toISOString(),
      entry.actor,
      entry.action,
      entry.entity,
      entry.entityId ?? null,
      entry.before === undefined ? null : JSON.stringify(maskPersonal(entry.before)),
      entry.after === undefined ? null : JSON.stringify(maskPersonal(entry.after)),
      entry.requestId ?? null,
    ],
  );
}

/** Who made a change and in which Workspace context, for a store that writes the change and its audit row together (CR1-R3). */
export interface AuditBy {
  actor: string;
  ctx: WorkspaceContext;
}

/** Writes one audit row for a domain service that has no client of its own. Must join the caller's transaction. */
export type AuditWriter = (entry: AuditEntry, ctx: WorkspaceContext) => Promise<void>;

/**
 * An AuditWriter on a createPgTx client: inside `runner.run` the row joins the ambient transaction, so a rollback removes it with
 * the change it describes.
 */
export function createPgAuditWriter(client: TxClient): AuditWriter {
  return (entry, ctx) => withWorkspace(client, ctx.workspaceId, (tx) => recordAudit(tx, ctx, entry));
}
