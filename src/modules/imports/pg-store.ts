// Postgres store for the import start and answer flow (tasks 18.3, 19.3, 20.2). Each call is one workspace transaction (RLS).
// While a question is open the decoded file text is one source_items row of kind 'pending_export'; finish() deletes it in the same
// transaction that writes the real Source_Items and enqueues pipeline_extract, so a crash leaves either the question or the result.
// Plan limits (CR-01 task 63.2; CR1-R56.3, CR1-R56.5, CR1-P11): a new import is checked, in the transaction that inserts it,
// against import_max_mb (the file's size), storage_mb (the decoded text it keeps) and imports_month (one per accepted
// import, counted after the insert, so a file sent again counts nothing). A hard limit throws LimitRefused and nothing is
// written; the server's own upload size limits (SIZE_LIMITS) are checked before this and still apply.
// A paste (W2-G5) that needs no question is created with its Source_Items and its pipeline_extract job in one transaction;
// storage_mb then counts the items' text.
// CR-02 W3-L3 (CR2-R37.1): a file the browser put in S3 is created "pending" with a placeholder hash and an import_receive job
// in one transaction; received() then writes the Worker's answer: the real hash and the pending text (storage_mb counted then),
// or a refusal; the same file imported before refuses the new import and names the earlier one.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { now } from "../../platform/clock/index.ts";
import { enforce, isLimitRefused } from "../../platform/limits/enforce.ts";
import { enqueue } from "../../platform/jobs/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { QUEUES } from "../extract/pipeline/index.ts";
import { IMPORT_RECEIVE_QUEUE, type ImportRow, type ImportSourceKind, type ImportWriteStore, type NewSourceItem } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PENDING_KIND = "pending_export";
const MIB = 1_048_576;

async function offsetOf(tx: TxClient, ws: string): Promise<number> {
  return Number(rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.clock_offset_days ?? 0);
}

async function insertItems(tx: TxClient, ws: string, importId: string, items: readonly NewSourceItem[]): Promise<void> {
  for (const it of items) {
    await tx.query("INSERT INTO source_items (workspace_id, import_id, kind, occurred_at, author_label, text, raw_ref) VALUES ($1::uuid, $2::uuid, $3, $4::timestamptz, $5, $6, $7)", [
      ws,
      importId,
      it.kind,
      it.occurredAt,
      it.authorLabel,
      it.text,
      it.rawRef ?? null,
    ]);
  }
}

/** `client` must support `scoped` (createPgTx(pool).client), so each method is one transaction. */
export function createPgImportWriteStore(client: TxClient): ImportWriteStore {
  return {
    create: (ws, i) =>
      withWorkspace(client, ws, async (tx) => {
        // The same file again is the existing import (AC-R29.7): not a new import, so no limit applies to it.
        const before = rowsOf(await tx.query("SELECT id FROM imports WHERE workspace_id = $1::uuid AND source = $2 AND file_hash = $3", [ws, i.source, i.fileHash]))[0];
        if (before) return { id: String(before.id), created: false };
        const ctx = { workspaceId: ws, clockOffsetDays: await offsetOf(tx, ws) };
        const at = now(ctx);
        if (i.sizeBytes !== undefined) await enforce(tx, ws, "import_max_mb", i.sizeBytes / MIB, at);
        if (i.pendingText !== null) await enforce(tx, ws, "storage_mb", Buffer.byteLength(i.pendingText, "utf8") / MIB, at);
        const items = i.items ?? [];
        if (items.length > 0) await enforce(tx, ws, "storage_mb", items.reduce((n, it) => n + Buffer.byteLength(it.text, "utf8"), 0) / MIB, at);
        const inserted = rowsOf(
          await tx.query(
            `INSERT INTO imports (workspace_id, source, file_hash, status, counts, errors, started_by)
             VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::jsonb, $7::uuid)
             ON CONFLICT (workspace_id, source, file_hash) DO NOTHING RETURNING id`,
            [ws, i.source, i.fileHash, i.status, JSON.stringify(i.counts), JSON.stringify(i.errors), i.startedBy],
          ),
        )[0];
        if (!inserted) {
          const existing = rowsOf(await tx.query("SELECT id FROM imports WHERE workspace_id = $1::uuid AND source = $2 AND file_hash = $3", [ws, i.source, i.fileHash]))[0];
          if (!existing) throw new Error("import conflict without a row");
          return { id: String(existing.id), created: false };
        }
        const id = String(inserted.id);
        if (i.pendingText !== null) {
          await tx.query("INSERT INTO source_items (workspace_id, import_id, kind, text) VALUES ($1::uuid, $2::uuid, $3, $4)", [ws, id, PENDING_KIND, i.pendingText]);
        }
        await insertItems(tx, ws, id, items);
        await enforce(tx, ws, "imports_month", 1, at);
        // A paste that needs no question starts the pipeline in the same transaction (W2-G5).
        if (items.length > 0) await enqueue(tx, { workspaceId: ws, queue: QUEUES.extract, payload: { importId: id, clockOffsetDays: ctx.clockOffsetDays } }, `${QUEUES.extract}:${id}`);
        // A file in S3 (CR2-R37.1): the Worker reads it; the key travels in the job, not in the import.
        if (i.receiveKey) await enqueue(tx, { workspaceId: ws, queue: IMPORT_RECEIVE_QUEUE, payload: { importId: id, kind: i.source, key: i.receiveKey } }, `${IMPORT_RECEIVE_QUEUE}:${id}`);
        await recordAudit(tx, ctx, { actor: i.startedBy ?? "system", action: "import.start", entity: "import", entityId: id, before: null, after: { source: i.source, status: i.status, items: items.length } });
        return { id, created: true };
      }),
    get: async (ws, id) => {
      if (!UUID.test(id)) return null;
      return withWorkspace(client, ws, async (tx): Promise<ImportRow | null> => {
        const row = rowsOf(
          await tx.query("SELECT i.id, i.source, i.status, i.counts, w.timezone, w.name AS business_name FROM imports i JOIN workspaces w ON w.id = i.workspace_id WHERE i.workspace_id = $1::uuid AND i.id = $2::uuid", [ws, id]),
        )[0];
        if (!row) return null;
        const pending = rowsOf(await tx.query("SELECT text FROM source_items WHERE workspace_id = $1::uuid AND import_id = $2::uuid AND kind = $3 LIMIT 1", [ws, id, PENDING_KIND]))[0];
        return {
          id: String(row.id),
          source: String(row.source) as ImportSourceKind,
          status: String(row.status),
          counts: row.counts && typeof row.counts === "object" ? (row.counts as Record<string, unknown>) : {},
          pendingText: pending ? String(pending.text ?? "") : null,
          timeZone: row.timezone == null ? undefined : String(row.timezone),
          // The business itself, never offered as a buyer in a group chat (W3-G7).
          businessName: row.business_name == null ? undefined : String(row.business_name),
        };
      });
    },
    received: (ws, id, r) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query("SELECT source, status FROM imports WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, id]))[0];
        if (!row || row.status !== "pending") return "gone" as const;
        const ctx = { workspaceId: ws, clockOffsetDays: await offsetOf(tx, ws) };
        const refuse = async (errors: string[], counts: Record<string, unknown>, outcome: "done" | "duplicate") => {
          await tx.query("UPDATE imports SET status = 'refused', errors = $3::jsonb, counts = $4::jsonb WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id, JSON.stringify(errors), JSON.stringify(counts)]);
          await recordAudit(tx, ctx, { actor: "system:import_receive", action: "import.receive", entity: "import", entityId: id, before: { status: "pending" }, after: { status: "refused", duplicate: outcome === "duplicate" } });
          return outcome;
        };
        if (!r.ok) return refuse([r.message], {}, "done");
        const earlier = rowsOf(await tx.query("SELECT id FROM imports WHERE workspace_id = $1::uuid AND source = $2 AND file_hash = $3 AND id <> $4::uuid", [ws, row.source, r.fileHash, id]))[0];
        if (earlier) return refuse(["This file was imported before. Open the earlier import from the Imports page."], { duplicateOf: String(earlier.id) }, "duplicate");
        try {
          await enforce(tx, ws, "storage_mb", Buffer.byteLength(r.pendingText, "utf8") / MIB, now(ctx));
        } catch (e) {
          // A hard storage limit refuses the file with words, instead of failing the job until it gives up.
          if (isLimitRefused(e)) return refuse(["This file would pass your plan's storage limit, so nothing was imported. Ask the workspace owner about the plan."], {}, "done");
          throw e;
        }
        await tx.query("UPDATE imports SET status = 'needs_answer', file_hash = $3 WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id, r.fileHash]);
        await tx.query("INSERT INTO source_items (workspace_id, import_id, kind, text) VALUES ($1::uuid, $2::uuid, $3, $4)", [ws, id, PENDING_KIND, r.pendingText]);
        await recordAudit(tx, ctx, { actor: "system:import_receive", action: "import.receive", entity: "import", entityId: id, before: { status: "pending" }, after: { status: "needs_answer" } });
        return "done" as const;
      }),
    finish: (ws, id, r) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query("SELECT status FROM imports WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, id]))[0];
        if (!row || row.status !== "needs_answer") return false;
        await tx.query("DELETE FROM source_items WHERE workspace_id = $1::uuid AND import_id = $2::uuid AND kind = $3", [ws, id, PENDING_KIND]);
        await insertItems(tx, ws, id, r.items);
        await tx.query("UPDATE imports SET status = $3, counts = $4::jsonb, errors = $5::jsonb WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id, r.status, JSON.stringify(r.counts), JSON.stringify(r.errors)]);
        const clockOffsetDays = await offsetOf(tx, ws);
        if (r.items.length > 0) {
          await enqueue(tx, { workspaceId: ws, queue: QUEUES.extract, payload: { importId: id, clockOffsetDays } }, `${QUEUES.extract}:${id}`);
        }
        await recordAudit(tx, { workspaceId: ws, clockOffsetDays }, { actor: r.actor, action: "import.answer", entity: "import", entityId: id, before: { status: "needs_answer" }, after: { status: r.status, items: r.items.length } });
        return true;
      }),
  };
}

/** The pipeline's last step marks the import finished (Worker side). */
export async function markImportDone(client: TxClient, ws: string, importId: string): Promise<void> {
  await withWorkspace(client, ws, (tx) =>
    tx.query(
      "UPDATE imports SET status = 'done', counts = counts || jsonb_build_object('processed', COALESCE(counts->'total', '0'::jsonb)) WHERE workspace_id = $1::uuid AND id = $2::uuid AND status = 'processing'",
      [ws, importId],
    ),
  );
}

export interface ImportFact {
  kind: string;
  value: string;
  quote: string;
  confidence: string;
  /** facts.simulated: a Simulator port wrote it (CR1-R14.1). */
  simulated: boolean;
}

/** Facts taken from one import, for the Import result page. */
export async function importFacts(client: TxClient, ws: string, importId: string, limit = 300): Promise<ImportFact[]> {
  if (!UUID.test(importId)) return [];
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(await tx.query("SELECT kind, value, quote, confidence_label, simulated FROM facts WHERE workspace_id = $1::uuid AND import_ref = $2 ORDER BY ord LIMIT $3", [ws, importId, limit])).map((r) => ({
      kind: String(r.kind),
      value: typeof r.value === "string" ? r.value : JSON.stringify(r.value),
      quote: String(r.quote ?? ""),
      confidence: String(r.confidence_label ?? "low"),
      simulated: r.simulated === true,
    })),
  );
}

export interface StitchedPerson {
  /** people.id: the person the import's messages now belong to, after any applied merge. */
  id: string;
  name: string;
  status: string;
}

export interface WaitingDraft {
  id: string;
  personId: string;
  channel: string;
  /** "waiting" (for a person to approve) or "approved" (not yet handed over). */
  status: string;
}

/** At most this many people and drafts are listed on the Import result. */
export const STITCH_LIMIT = 20;

/**
 * Who an import joined (CR2-R26.2, W2-G5): the people holding its messages (interactions on its Source_Items, mentions left out),
 * each followed up any chain of applied merges to the person that survived, and the open drafts of those people (waiting or
 * approved, not yet handed over), whatever made them: a booth visit's follow-up, a revival, a manual draft. Reads only.
 */
export async function importStitch(client: TxClient, ws: string, importId: string): Promise<{ people: StitchedPerson[]; drafts: WaitingDraft[] }> {
  if (!UUID.test(importId)) return { people: [], drafts: [] };
  return withWorkspace(client, ws, async (tx) => {
    const people = rowsOf(
      await tx.query(
        "WITH RECURSIVE held AS (" +
          "SELECT DISTINCT i.person_id AS id FROM interactions i JOIN source_items s ON s.id = i.source_item_id AND s.workspace_id = i.workspace_id " +
          "WHERE i.workspace_id = $1::uuid AND s.import_id = $2::uuid AND i.direction <> 'mention'), " +
          "up(start, id, depth) AS (SELECT id, id, 0 FROM held UNION ALL " +
          "SELECT up.start, m.survivor_person_id, up.depth + 1 FROM up JOIN merges m ON m.merged_person_id = up.id AND m.workspace_id = $1::uuid AND m.status = 'applied' WHERE up.depth < 20), " +
          "top AS (SELECT DISTINCT ON (start) start, id FROM up ORDER BY start, depth DESC) " +
          "SELECT DISTINCT p.id, p.display_name, p.status FROM top JOIN people p ON p.id = top.id AND p.workspace_id = $1::uuid ORDER BY p.display_name, p.id LIMIT $3",
        [ws, importId, STITCH_LIMIT],
      ),
    ).map((r) => ({ id: String(r.id), name: String(r.display_name ?? ""), status: String(r.status) }));
    const active = people.filter((p) => p.status === "active").map((p) => p.id);
    const drafts =
      active.length === 0
        ? []
        : rowsOf(
            await tx.query("SELECT id, person_id, channel, status FROM drafts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND status IN ('waiting', 'approved') ORDER BY created_at DESC, id DESC LIMIT $3", [
              ws,
              active,
              STITCH_LIMIT,
            ]),
          ).map((r) => ({ id: String(r.id), personId: String(r.person_id), channel: String(r.channel), status: String(r.status) }));
    return { people, drafts };
  });
}
