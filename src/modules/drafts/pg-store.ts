// Postgres DraftStore (AC-R11.2a, AC-R12.4a). UNVERIFIED: written without a database. Column names follow db/migrations/0003.
// The drafts table has no subject column, so the subject rides in evidence_refs as {"refs": [...], "subject": "..."};
// reads also accept a bare array. person ids such as p_<item> map to uuids with identityUuid, so Draft.personId reads back as the uuid. saveIf is one conditional UPDATE and rowCount decides, so a concurrent withdrawal's
// `blocked` cannot be overwritten. Build the client with createPgTx so saveIf joins the withdrawal transaction.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { identityUuid } from "../identity/pg-store.ts";
import type { Draft, DraftStatus, DraftStore } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const parseJson = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);

const COLS = "id, workspace_id, person_id, channel, purpose, body, evidence_refs, status, blocked_reason, approved_by, handed_over_at, created_at";

const packEvidence = (d: Draft): string => JSON.stringify({ refs: d.evidenceRefs, subject: d.subject });

function toDraft(r: Row): Draft {
  const ev = parseJson(r.evidence_refs);
  const refs = Array.isArray(ev) ? ev : ((ev as { refs?: unknown[] } | null)?.refs ?? []);
  const subject = Array.isArray(ev) ? null : ((ev as { subject?: string | null } | null)?.subject ?? null);
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    personId: String(r.person_id),
    channel: r.channel as Draft["channel"],
    purpose: r.purpose as Draft["purpose"],
    body: String(r.body),
    subject,
    evidenceRefs: refs.map(String),
    status: r.status as DraftStatus,
    blockedReason: r.blocked_reason == null ? null : String(r.blocked_reason),
    approvedBy: r.approved_by == null ? null : String(r.approved_by),
    handedOverAt: r.handed_over_at == null ? null : iso(r.handed_over_at),
    createdAt: iso(r.created_at),
  };
}

const SET_CLAUSE = "body = $3, evidence_refs = $4::jsonb, status = $5, blocked_reason = $6, approved_by = $7::uuid, handed_over_at = $8::timestamptz";
const setParams = (d: Draft): unknown[] => [d.body, packEvidence(d), d.status, d.blockedReason, d.approvedBy, d.handedOverAt];

export function createPgDraftStore(client: TxClient): DraftStore {
  return {
    insert: (d) =>
      withWorkspace(client, d.workspaceId, async (tx) => {
        await tx.query(
          `INSERT INTO drafts (id, workspace_id, created_at, person_id, channel, purpose, body, evidence_refs, status, blocked_reason, approved_by, handed_over_at)
           VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4::uuid, $5, $6, $7, $8::jsonb, $9, $10, $11::uuid, $12::timestamptz)`,
          [d.id, d.workspaceId, d.createdAt, identityUuid(d.workspaceId, d.personId), d.channel, d.purpose, d.body, packEvidence(d), d.status, d.blockedReason, d.approvedBy, d.handedOverAt],
        );
      }),
    get: (ws, id) =>
      withWorkspace(client, ws, async (tx) => {
        const rows = rowsOf(await tx.query(`SELECT ${COLS} FROM drafts WHERE id = $1::uuid AND workspace_id = $2::uuid`, [id, ws]));
        return rows[0] ? toDraft(rows[0]) : null;
      }),
    save: (d) =>
      withWorkspace(client, d.workspaceId, async (tx) => {
        const r = await tx.query(`UPDATE drafts SET ${SET_CLAUSE} WHERE id = $1::uuid AND workspace_id = $2::uuid`, [d.id, d.workspaceId, ...setParams(d)]);
        if (countOf(r) !== 1) throw new Error("draft not found");
      }),
    saveIf: (d, expected) =>
      withWorkspace(client, d.workspaceId, async (tx) => {
        const r = await tx.query(
          `UPDATE drafts SET ${SET_CLAUSE} WHERE id = $1::uuid AND workspace_id = $2::uuid AND status = $9`,
          [d.id, d.workspaceId, ...setParams(d), expected],
        );
        return countOf(r) === 1;
      }),
    forPerson: (ws, personId) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(await tx.query(`SELECT ${COLS} FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY created_at, id`, [ws, identityUuid(ws, personId)])).map(toDraft),
      ),
  };
}
