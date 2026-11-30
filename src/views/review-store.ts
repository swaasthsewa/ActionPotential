// Postgres reader for the Review_Queue page. UNVERIFIED: written without a database. Reads only; RLS scopes by workspace.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import type { ReviewRecord } from "./review.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const str = (v: unknown): string | null => (v == null ? null : String(v));
export const REVIEW_LIMIT = 200;

export const toReviewRecord = (r: Row): ReviewRecord => ({
  id: String(r.id),
  importId: String(r.import_ref),
  importSource: str(r.import_source),
  reason: String(r.reason),
  detail: String(r.detail),
  fact: r.fact_kind == null ? null : { kind: String(r.fact_kind), value: String(r.fact_value ?? ""), quote: str(r.fact_quote), confidence: str(r.fact_confidence), status: str(r.fact_status) },
});

export async function loadReviewRecords(client: TxClient, workspaceId: string): Promise<ReviewRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT ri.id, ri.import_ref, ri.reason, ri.detail, im.source AS import_source, " +
          "f.kind AS fact_kind, f.value #>> '{}' AS fact_value, f.quote AS fact_quote, f.confidence_label AS fact_confidence, f.status AS fact_status " +
          "FROM review_items ri " +
          "LEFT JOIN imports im ON im.id::text = ri.import_ref AND im.workspace_id = ri.workspace_id " +
          "LEFT JOIN facts f ON f.id = ri.fact_id AND f.workspace_id = ri.workspace_id " +
          "WHERE ri.workspace_id = $1::uuid ORDER BY ri.created_at DESC, ri.id DESC LIMIT $2",
        [workspaceId, REVIEW_LIMIT],
      ),
    ).map(toReviewRecord),
  );
}
