// Postgres ErasureStore (original tasks 35.1 and 35.2, CR1-R42). Columns follow migrations 0003, 0008, 0017, 0023, 0025 and 0026.
// Build it on a createPgTx client (workspaceTx() in the Web process): inside TxRunner.run every call joins the one workspace
// transaction, so erase_person, the `erased` events, the request completion and the checkpoint commit together.
// erase_person is SECURITY DEFINER and refuses unless app.workspace_id is the workspace it erases, which withWorkspace sets.
import { recordAudit } from "../../platform/audit/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { ledgerLock } from "../../platform/keys/index.ts";
import { EVENT_COLS, RECEIPT_COLS, toReceipt } from "../consent/ledger/pg-store.ts";
import { CHECKPOINT_COLS, toCheckpoint } from "../consent/checkpoint/pg-store.ts";
import type { ConsentEvent } from "../consent/types.ts";
import type { ReminderKind } from "../next-action/contracts.ts";
import { titleOf } from "../../views/today-reminders.ts";
import type { ErasureOutcome, ErasureRequest, ErasureStore, OpenErasureRequest } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v == null ? null : iso(v));
const strOrNull = (v: unknown): string | null => (v == null ? null : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const REQUEST_COLS = "id, workspace_id, person_id, receipt_id, requested_at, due_at, completed_at, completed_by";

export const toRequest = (r: Row): ErasureRequest => ({
  id: String(r.id),
  workspaceId: String(r.workspace_id),
  personId: String(r.person_id),
  receiptId: strOrNull(r.receipt_id),
  requestedAt: iso(r.requested_at),
  dueAt: iso(r.due_at),
  completedAt: isoOrNull(r.completed_at),
  completedBy: strOrNull(r.completed_by),
});

const toEvent = (r: Row): ConsentEvent => ({
  id: String(r.id),
  workspaceId: String(r.workspace_id),
  receiptId: String(r.receipt_id),
  seq: Number(r.seq),
  kind: r.kind as ConsentEvent["kind"],
  at: iso(r.at),
  actor: String(r.actor),
  payloadDigest: String(r.payload_digest),
  prevHash: String(r.prev_hash),
  hash: String(r.hash),
});

/** Parses erase_person()'s jsonb result. */
export function toOutcome(v: unknown): ErasureOutcome | null {
  if (v == null) return null;
  const o = (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;
  const receipts = Array.isArray(o.receipts) ? (o.receipts as Record<string, unknown>[]) : [];
  return {
    alreadyErased: o.already_erased === true,
    people: Array.isArray(o.people) ? (o.people as unknown[]).map(String) : [],
    receipts: receipts.map((r) => ({ id: String(r.id), payloadDigest: String(r.payload_digest) })),
    deleted: Object.fromEntries(Object.entries((o.deleted as Record<string, unknown> | null) ?? {}).map(([k, n]) => [k, Number(n)])),
  };
}

const JOINED =
  "WITH RECURSIVE joined(id) AS (SELECT $2::uuid UNION SELECT m.merged_person_id FROM merges m JOIN joined j ON m.survivor_person_id = j.id " +
  "WHERE m.workspace_id = $1::uuid AND m.status = 'applied') ";

/** Open requests for Today and `/admin`, oldest due first (CR1-R42.4). */
export async function openErasureRequests(client: TxClient, ws: string): Promise<OpenErasureRequest[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT r.id, r.person_id, p.display_name, r.requested_at, r.due_at FROM erasure_requests r JOIN people p ON p.id = r.person_id AND p.workspace_id = r.workspace_id " +
          "WHERE r.workspace_id = $1::uuid AND r.completed_at IS NULL ORDER BY r.due_at, r.id LIMIT 200",
        [ws],
      ),
    ).map((r) => ({ id: String(r.id), personId: String(r.person_id), personName: String(r.display_name), requestedAt: iso(r.requested_at), dueAt: iso(r.due_at) })),
  );
}

export function createPgErasureStore(client: TxClient): ErasureStore {
  return {
    erasePerson: (ws, personId, actor) =>
      withWorkspace(client, ws, async (tx) => toOutcome(rowsOf(await tx.query("SELECT erase_person($1::uuid, $2::uuid, $3) AS result", [ws, personId, actor]))[0]?.result)),

    completeOpenRequests: (ctx, personIds, completedBy, actor, at) =>
      withWorkspace(client, ctx.workspaceId, async (tx) => {
        if (personIds.length === 0) return [];
        const ids = rowsOf(
          await tx.query(
            "UPDATE erasure_requests SET completed_at = $3::timestamptz, completed_by = $4::uuid WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND completed_at IS NULL RETURNING id, person_id",
            [ctx.workspaceId, personIds, at.toISOString(), completedBy],
          ),
        );
        for (const r of ids) {
          await recordAudit(tx, ctx, {
            actor,
            action: "erasure_request.complete",
            entity: "erasure_request",
            entityId: String(r.id),
            before: { completed: false },
            after: { completed: true, person: String(r.person_id), completed_by: completedBy },
          });
        }
        return ids.map((r) => String(r.id));
      }),

    openRequest: (ctx, personId, receiptId, actor, at) =>
      withWorkspace(client, ctx.workspaceId, async (tx) => {
        const ws = ctx.workspaceId;
        // The ledger lock orders this with erase_person, so a request is never opened for someone being erased right now.
        await ledgerLock(tx, ws);
        const person = rowsOf(await tx.query("SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, personId]))[0];
        if (!person) return null;
        if (person.status === "erased") return { erased: true as const };
        const receipt = receiptId && UUID.test(receiptId) ? receiptId : null;
        const inserted = rowsOf(
          await tx.query(
            `INSERT INTO erasure_requests (workspace_id, person_id, receipt_id, requested_at, due_at)
             VALUES ($1::uuid, $2::uuid, $3::uuid, $4::timestamptz, $4::timestamptz + interval '30 days')
             ON CONFLICT (workspace_id, person_id) WHERE completed_at IS NULL DO NOTHING RETURNING ${REQUEST_COLS}`,
            [ws, personId, receipt, at.toISOString()],
          ),
        )[0];
        if (inserted) {
          // Ids and dates only (CR1-R3.3).
          await recordAudit(tx, ctx, {
            actor,
            action: "erasure_request.create",
            entity: "erasure_request",
            entityId: String(inserted.id),
            before: null,
            after: { person: personId, receipt, due_at: iso(inserted.due_at) },
          });
          return { request: toRequest(inserted), created: true };
        }
        const open = rowsOf(await tx.query(`SELECT ${REQUEST_COLS} FROM erasure_requests WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND completed_at IS NULL`, [ws, personId]))[0];
        if (!open) throw new Error("the open erasure request could not be read back");
        return { request: toRequest(open), created: false };
      }),

    getRequest: (ws, id) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query(`SELECT ${REQUEST_COLS} FROM erasure_requests WHERE workspace_id = $1::uuid AND id = $2::uuid`, [ws, id]))[0];
        return row ? toRequest(row) : null;
      }),

    openRequests: (ws) => openErasureRequests(client, ws),

    personExport: (ws, personId) =>
      withWorkspace(client, ws, async (tx) => {
        const p = rowsOf(
          await tx.query(
            "SELECT p.id, p.display_name, p.title, o.name AS organisation, p.status, p.minor_flag, p.created_at FROM people p " +
              "LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
            [ws, personId],
          ),
        )[0];
        if (!p) return null;
        const people = rowsOf(await tx.query(`${JOINED}SELECT id FROM joined ORDER BY id`, [ws, personId])).map((r) => String(r.id));
        const identities = rowsOf(
          await tx.query("SELECT kind, value_normalised, verified FROM identities WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) ORDER BY kind, value_normalised", [ws, people]),
        ).map((r) => ({ kind: String(r.kind), value: String(r.value_normalised), verified: r.verified === true }));
        const facts = rowsOf(
          await tx.query(
            "SELECT id, kind, value, quote, status, confidence_label, source_ref, created_at FROM facts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) " +
              "AND kind NOT IN ('identity_person', 'identity_proposal') ORDER BY ord",
            [ws, people],
          ),
        ).map((r) => ({
          id: String(r.id),
          kind: String(r.kind),
          value: r.value,
          quote: strOrNull(r.quote),
          status: String(r.status),
          confidence: strOrNull(r.confidence_label),
          sourceRef: strOrNull(r.source_ref),
          createdAt: iso(r.created_at),
        }));
        const interactions = rowsOf(
          await tx.query("SELECT id, channel, direction, occurred_at, summary FROM interactions WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) ORDER BY occurred_at, id", [ws, people]),
        ).map((r) => ({ id: String(r.id), channel: String(r.channel), direction: String(r.direction), occurredAt: iso(r.occurred_at), summary: strOrNull(r.summary) }));
        const drafts = rowsOf(
          await tx.query("SELECT id, channel, purpose, status, body, created_at, outcome FROM drafts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) ORDER BY created_at, id", [ws, people]),
        ).map((r) => ({ id: String(r.id), channel: String(r.channel), purpose: String(r.purpose), status: String(r.status), body: String(r.body), createdAt: iso(r.created_at), outcome: strOrNull(r.outcome) }));
        // CR2-R11.3 (W5-06): the reminders of the person and everyone merged into them; no reminder, assignee or actor id.
        const reminders = rowsOf(
          await tx.query(
            "SELECT kind, note, due_on::text AS due_on, snoozed_until::text AS snoozed_until, created_at, done_at FROM reminders " +
              "WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) ORDER BY due_on, created_at, id",
            [ws, people],
          ),
        ).map((r) => ({
          title: titleOf(String(r.kind) as ReminderKind, String(p.display_name)),
          kind: String(r.kind),
          note: strOrNull(r.note),
          dueOn: String(r.due_on),
          snoozedUntil: strOrNull(r.snoozed_until),
          state: r.done_at == null ? ("open" as const) : ("done" as const),
          createdAt: iso(r.created_at),
          doneAt: isoOrNull(r.done_at),
        }));
        const receipts = rowsOf(
          await tx.query(`SELECT ${RECEIPT_COLS} FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) ORDER BY captured_at, id`, [ws, people]),
        ).map((r) => {
          const { fieldSalts: _salts, ...pub } = toReceipt(r);
          return pub;
        });
        const events = receipts.length === 0
          ? []
          : rowsOf(await tx.query(`SELECT ${EVENT_COLS} FROM consent_events WHERE workspace_id = $1::uuid AND receipt_id = ANY($2::uuid[]) ORDER BY seq`, [ws, receipts.map((r) => r.id)])).map(toEvent);
        const head = rowsOf(await tx.query("SELECT seq, encode(hash, 'hex') AS hash FROM consent_events WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1", [ws]))[0];
        const cp = rowsOf(await tx.query(`SELECT ${CHECKPOINT_COLS} FROM ledger_checkpoints WHERE workspace_id = $1::uuid ORDER BY seq DESC LIMIT 1`, [ws]))[0];
        const latest = cp ? toCheckpoint(cp) : null;
        const status = p.status === "withdrawn" || p.status === "erased" ? p.status : "active";
        return {
          person: {
            id: String(p.id),
            displayName: String(p.display_name),
            title: strOrNull(p.title),
            organisation: strOrNull(p.organisation),
            status,
            minorFlag: p.minor_flag === true,
            createdAt: iso(p.created_at),
          },
          people,
          identities,
          facts,
          interactions,
          drafts,
          reminders,
          receipts,
          events,
          ledger: {
            head: head ? { seq: Number(head.seq), hash: String(head.hash) } : null,
            latestCheckpoint: latest ? { seq: latest.seq, headHash: latest.headHash, at: latest.at, keyId: latest.keyId, signature: latest.signature } : null,
          },
        };
      }),
  };
}
