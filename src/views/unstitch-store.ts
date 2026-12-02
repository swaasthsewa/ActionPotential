// Postgres side of Unstitch (CR-01 task 24.1: CR1-R34a.1, CR1-R34a.2, AC-R8.3). Build it on a createPgTx client
// (workspaceClient() in the Web process): the identity store calls inside join the one workspace transaction, so the restore,
// the keep-apart and the audit row commit together or not at all.
// Keep-apart: undoMerge marks the Merge `undone`, and Identity_Resolver.resolve carries undone merges over and never joins
// their two sides again (src/modules/identity/index.ts, splitsUndone), so a later import cannot merge them back.
import type { WorkspaceContext } from "../platform/clock/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createIdentityResolver, type Merge } from "../modules/identity/index.ts";
import { createPgIdentityStore, identityUuid } from "../modules/identity/pg-store.ts";
import { mergeUndoBlock, type MergeSnapshotRecord, type UnstitchResult } from "./unstitch.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

const parse = (v: unknown): Partial<Merge> | null => {
  try {
    const m = typeof v === "string" ? JSON.parse(v) : v;
    return m && typeof m === "object" ? (m as Partial<Merge>) : null;
  } catch {
    return null;
  }
};

/** A merges row as a MergeSnapshotRecord, or null when its snapshot cannot be read. */
export function toMergeRecord(r: Row): MergeSnapshotRecord | null {
  const m = parse(r.snapshot);
  if (!m || typeof m.id !== "string" || typeof m.survivorId !== "string" || typeof m.mergedId !== "string") return null;
  return {
    id: String(r.id).toLowerCase(),
    domainId: m.id,
    seq: Number.isFinite(Number(m.seq)) ? Number(m.seq) : 0,
    rule: typeof m.rule === "string" ? m.rule : String(r.rule ?? ""),
    value: typeof m.value === "string" ? m.value : "",
    status: r.status === "undone" ? "undone" : "applied",
    at: typeof m.at === "string" ? m.at : iso(r.created_at),
    survivorUuid: String(r.survivor_person_id).toLowerCase(),
    mergedUuid: String(r.merged_person_id).toLowerCase(),
    survivorDomainId: m.survivorId,
    mergedDomainId: m.mergedId,
    survivorName: m.snapshot?.survivor?.name ?? null,
    mergedName: m.snapshot?.merged?.name ?? null,
  };
}

export const MERGE_COLS = "id, status, rule, snapshot, created_at, survivor_person_id, merged_person_id";

/** Every merge of the workspace, applied and undone. */
export async function loadMerges(client: TxClient, ws: string): Promise<MergeSnapshotRecord[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(await tx.query(`SELECT ${MERGE_COLS} FROM merges WHERE workspace_id = $1::uuid ORDER BY created_at, id`, [ws]))
      .map(toMergeRecord)
      .filter((m): m is MergeSnapshotRecord => m !== null),
  );
}

/**
 * Undoes one merge of `personId` (its survivor or the person merged into it): restores both people from the snapshot, keeps
 * them apart, and writes exactly one masked `person.unstitch` audit row. The matched value never reaches the audit row.
 */
export function unstitchMerge(client: TxClient, ctx: WorkspaceContext, actor: string, personId: string, mergeId: string): Promise<UnstitchResult> {
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx): Promise<UnstitchResult> => {
    // The same lock as the Review page's merge decisions: two identity changes at once would each save over the other.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`review-identity:${ws}`]);
    const row = rowsOf(await tx.query(`SELECT ${MERGE_COLS} FROM merges WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE`, [ws, mergeId]))[0];
    const rec = row ? toMergeRecord(row) : null;
    if (!rec || (rec.survivorUuid !== personId && rec.mergedUuid !== personId)) return { ok: false, code: "gone" };
    if (rec.status === "undone") return { ok: false, code: "done" };
    const store = createPgIdentityStore(client);
    const state = await store.load(ws);
    const merge = state.merges.find((m) => identityUuid(ws, m.id) === mergeId);
    if (!merge) return { ok: false, code: "gone" };
    if (merge.status === "undone") return { ok: false, code: "done" };
    const all = state.merges.map((m): MergeSnapshotRecord => ({
      ...rec,
      id: identityUuid(ws, m.id),
      domainId: m.id,
      seq: m.seq,
      status: m.status,
      survivorDomainId: m.survivorId,
      mergedDomainId: m.mergedId,
      mergedName: m.snapshot.merged.name,
    }));
    const self = all.find((m) => m.domainId === merge.id);
    if (self && mergeUndoBlock(self, all) !== null) return { ok: false, code: "later" };
    await createIdentityResolver({ store }).undoMerge(merge.id, ctx);
    await recordAudit(tx, ctx, {
      actor,
      action: "person.unstitch",
      entity: "merge",
      entityId: mergeId,
      before: { status: "applied", rule: merge.rule },
      after: { status: "undone", survivor: identityUuid(ws, merge.survivorId), merged: identityUuid(ws, merge.mergedId), keep_apart: true },
    });
    return { ok: true };
  });
}
