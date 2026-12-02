// Postgres FactStore and ReviewQueuePort (AC-R31.5, AC-R31.6). UNVERIFIED: written without a database. Columns follow
// db/migrations/0003 and 0008. Build the client with createPgTx so a job's saves join the job transaction. Both writes are
// upserts by id, so a retried job adds nothing; the conflict update is limited to the same workspace.
import { withWorkspace, type TxClient } from "../../../platform/tenancy/index.ts";
import type { Confidence, FactStore, ReviewItem, ReviewQueuePort, ReviewReason, StoredFact } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

// ai_purpose and ai_model are written by save but not read back: identity resolution does not use them; the Person page reads
// them (src/views/stitch-store.ts).
const FACT_COLS = "id, workspace_id, import_ref, kind, value #>> '{}' AS value, quote, source_ref, confidence_label, simulated";
const REVIEW_COLS = "id, workspace_id, import_ref, reason, detail, source_ref, fact_id";
/**
 * Which pipeline Facts feed identity resolution (task 17.4, AC-R7.4). Only pipeline Facts carry a confidence label, so the
 * identity_person and identity_proposal rows never match. A rejected Fact never feeds it; a confirmed one does whatever its
 * confidence; otherwise high and medium do and low waits in the Review_Queue.
 */
export const ACCEPTED_SQL = "confidence_label IS NOT NULL AND status <> 'rejected' AND (confidence_label <> 'low' OR status = 'confirmed')";

const toFact = (r: Row): StoredFact => ({
  id: String(r.id).replace(/-/g, ""),
  workspaceId: String(r.workspace_id),
  importId: String(r.import_ref),
  kind: String(r.kind),
  value: String(r.value),
  quote: String(r.quote),
  sourceId: String(r.source_ref),
  confidence: r.confidence_label as Confidence,
  simulated: r.simulated === true,
});

const toItem = (r: Row): ReviewItem => ({
  id: String(r.id).replace(/-/g, ""),
  workspaceId: String(r.workspace_id),
  importId: String(r.import_ref),
  reason: r.reason as ReviewReason,
  detail: String(r.detail),
  sourceId: String(r.source_ref),
  factId: r.fact_id == null ? null : String(r.fact_id).replace(/-/g, ""),
});

/** Every row of a batch must belong to one workspace, because one call runs in one workspace scope. */
function oneWorkspace(rows: { workspaceId: string }[]): string | null {
  if (rows.length === 0) return null;
  const ws = rows[0].workspaceId;
  if (rows.some((r) => r.workspaceId !== ws)) throw new Error("a batch cannot span two workspaces");
  return ws;
}

export function createPgFactStore(client: TxClient): FactStore {
  return {
    async save(facts) {
      const ws = oneWorkspace(facts);
      if (ws === null) return;
      await withWorkspace(client, ws, async (tx) => {
        for (const f of facts) {
          await tx.query(
            `INSERT INTO facts (id, workspace_id, import_ref, kind, value, quote, source_ref, confidence_label, simulated, ai_purpose, ai_model)
             VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (id) DO UPDATE SET import_ref = EXCLUDED.import_ref, kind = EXCLUDED.kind, value = EXCLUDED.value,
               quote = EXCLUDED.quote, source_ref = EXCLUDED.source_ref, confidence_label = EXCLUDED.confidence_label, simulated = EXCLUDED.simulated,
               ai_purpose = EXCLUDED.ai_purpose, ai_model = EXCLUDED.ai_model
             WHERE facts.workspace_id = EXCLUDED.workspace_id AND facts.status = 'proposed'`,
            [f.id, f.workspaceId, f.importId, f.kind, JSON.stringify(f.value), f.quote, f.sourceId, f.confidence, f.simulated === true, f.aiPurpose ?? null, f.aiModel ?? null],
          );
        }
      });
    },
    accepted: (ws) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            `SELECT ${FACT_COLS} FROM facts WHERE workspace_id = $1::uuid AND ${ACCEPTED_SQL} ORDER BY ord`,
            [ws],
          ),
        ).map(toFact),
      ),
  };
}

export function createPgReviewQueue(client: TxClient): ReviewQueuePort {
  return {
    async add(items) {
      const ws = oneWorkspace(items);
      if (ws === null) return;
      await withWorkspace(client, ws, async (tx) => {
        for (const i of items) {
          await tx.query(
            `INSERT INTO review_items (id, workspace_id, import_ref, reason, detail, source_ref, fact_id)
             VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7::uuid)
             ON CONFLICT (id) DO UPDATE SET import_ref = EXCLUDED.import_ref, reason = EXCLUDED.reason, detail = EXCLUDED.detail,
               source_ref = EXCLUDED.source_ref, fact_id = EXCLUDED.fact_id
             WHERE review_items.workspace_id = EXCLUDED.workspace_id`,
            [i.id, i.workspaceId, i.importId, i.reason, i.detail, i.sourceId, i.factId],
          );
        }
      });
    },
    list: (ws) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(await tx.query(`SELECT ${REVIEW_COLS} FROM review_items WHERE workspace_id = $1::uuid ORDER BY ord`, [ws])).map(toItem),
      ),
  };
}
