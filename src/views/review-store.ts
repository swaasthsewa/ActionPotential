// Postgres reader for the Review_Queue page. UNVERIFIED: written without a database. Reads only; RLS scopes by workspace.
// Open items only: a decided item (resolution set, migration 0019) leaves the list. Possible duplicates come from the stored
// identity proposals, minus those a reviewer already merged or rejected (review_items rows of reason possible_duplicate).
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createPgIdentityStore } from "../modules/identity/pg-store.ts";
import { duplicateRecords, type AcceptAllRecord, type DuplicateRecord, type ReviewRecord } from "./review.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const str = (v: unknown): string | null => (v == null ? null : String(v));
export const REVIEW_LIMIT = 200;
export const DUPLICATE_LIMIT = 100;

export const toReviewRecord = (r: Row): ReviewRecord => ({
  id: String(r.id),
  importId: String(r.import_ref),
  importSource: str(r.import_source),
  reason: String(r.reason),
  detail: String(r.detail),
  fact: r.fact_kind == null ? null : { kind: String(r.fact_kind), value: String(r.fact_value ?? ""), quote: str(r.fact_quote), confidence: str(r.fact_confidence), status: str(r.fact_status), simulated: r.fact_simulated === true },
});

/**
 * The /review predicate for open review items (alias `ri`, workspace in $1): not yet decided, and not a possible duplicate,
 * because duplicates are listed from the identity proposals (openDuplicateRecords). Today counts with it too (CR1-R5.1).
 */
export const OPEN_REVIEW_ITEM_SQL = "ri.workspace_id = $1::uuid AND ri.resolution IS NULL AND ri.reason <> 'possible_duplicate'";

export async function loadReviewRecords(client: TxClient, workspaceId: string): Promise<ReviewRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT ri.id, ri.import_ref, ri.reason, ri.detail, im.source AS import_source, " +
          "f.kind AS fact_kind, f.value #>> '{}' AS fact_value, f.quote AS fact_quote, f.confidence_label AS fact_confidence, f.status AS fact_status, f.simulated AS fact_simulated " +
          "FROM review_items ri " +
          "LEFT JOIN imports im ON im.id::text = ri.import_ref AND im.workspace_id = ri.workspace_id " +
          "LEFT JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id " +
          `WHERE ${OPEN_REVIEW_ITEM_SQL} ` +
          "ORDER BY ri.created_at DESC, ri.id DESC LIMIT $2",
        [workspaceId, REVIEW_LIMIT],
      ),
    ).map(toReviewRecord),
  );
}

/** Proposal ids a reviewer already decided. */
export async function loadDecidedProposals(client: TxClient, workspaceId: string): Promise<Set<string>> {
  return withWorkspace(client, workspaceId, async (tx) =>
    new Set(
      rowsOf(
        await tx.query("SELECT source_ref FROM review_items WHERE workspace_id = $1::uuid AND reason = 'possible_duplicate' AND resolution IS NOT NULL", [workspaceId]),
      ).map((r) => String(r.source_ref)),
    ),
  );
}

/** Every open duplicate proposal: the stored identity proposals minus the decided ones. */
export async function openDuplicateRecords(client: TxClient, workspaceId: string): Promise<DuplicateRecord[]> {
  const state = await createPgIdentityStore(client).load(workspaceId);
  return duplicateRecords(state, await loadDecidedProposals(client, workspaceId));
}

export async function loadDuplicateRecords(client: TxClient, workspaceId: string): Promise<DuplicateRecord[]> {
  return (await openDuplicateRecords(client, workspaceId)).slice(0, DUPLICATE_LIMIT);
}

/**
 * CR1-R5.1, AC-R9.4c: what /review lists, counted without its page limits: open review items (OPEN_REVIEW_ITEM_SQL) plus open
 * duplicate proposals. Resolving an item or deciding a proposal lowers it at once.
 */
export async function countReviewWaiting(client: TxClient, workspaceId: string): Promise<number> {
  const items = await withWorkspace(client, workspaceId, async (tx) =>
    Number(rowsOf(await tx.query(`SELECT count(*) AS n FROM review_items ri WHERE ${OPEN_REVIEW_ITEM_SQL}`, [workspaceId]))[0]?.n ?? 0),
  );
  return items + (await openDuplicateRecords(client, workspaceId)).length;
}

/** Imports with high-confidence Facts still proposed (AC-R7.3), newest import first. */
export async function loadAcceptAllRecords(client: TxClient, workspaceId: string): Promise<AcceptAllRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT f.import_ref, im.source AS import_source, count(*)::int AS n, max(f.ord) AS last " +
          "FROM facts f LEFT JOIN imports im ON im.id::text = f.import_ref AND im.workspace_id = f.workspace_id " +
          "WHERE f.workspace_id = $1::uuid AND f.confidence_label = 'high' AND f.status = 'proposed' AND f.import_ref IS NOT NULL " +
          "GROUP BY f.import_ref, im.source ORDER BY last DESC LIMIT 50",
        [workspaceId],
      ),
    ).map((r) => ({ importId: String(r.import_ref), importSource: str(r.import_source), count: Number(r.n) })),
  );
}
