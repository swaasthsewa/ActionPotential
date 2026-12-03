// Postgres DraftStore (AC-R11.2a, AC-R12.4a). UNVERIFIED: written without a database. Column names follow db/migrations/0003.
// The drafts table has no subject column, so the subject rides in evidence_refs as {"refs": [...], "subject": "..."} (with
// "sources": [{id, text}] for a draft an AI_Gateway wrote, CR1-R38.2);
// reads also accept a bare array. person ids such as p_<item> map to uuids with identityUuid, so Draft.personId reads back as the uuid. saveIf is one conditional UPDATE and rowCount decides, so a concurrent withdrawal's
// `blocked` cannot be overwritten. Build the client with createPgTx so saveIf joins the withdrawal transaction.
// Every write records its masked audit row in the same transaction (CR1-R3.1, AC-R26.5).
// CR2-R9.4 (migration 0038): insert stores origin and campaign_id; reads return origin, campaign_id and sent_confirmed_at. Only
// recordOutcome (src/modules/outcomes/pg-store.ts) sets sent_confirmed_at, on "I sent it"; save and saveIf never touch it.
// This module is the only writer of INSERT INTO drafts (CR2-P2, tests/unit/drafts-single-writer.test.ts).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { identityUuid } from "../identity/pg-store.ts";
import type { SourceItem } from "../../platform/ai-gateway/index.ts";
import type { Draft, DraftAudit, DraftStatus, DraftStore } from "./index.ts";
import { DRAFT_ORIGINS, type DraftOrigin } from "./contracts.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const parseJson = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);

const COLS =
  "id, workspace_id, person_id, channel, purpose, body, evidence_refs, status, blocked_reason, approved_by, handed_over_at, created_at, simulated, " +
  "origin, campaign_id, sent_confirmed_at";
const isOrigin = (v: unknown): v is DraftOrigin => typeof v === "string" && (DRAFT_ORIGINS as readonly string[]).includes(v);

/** The evidence sources ride in evidence_refs too ({"refs", "subject", "sources"}), only when the draft has them (CR1-R38.2). */
const packEvidence = (d: Draft): string => JSON.stringify(d.sources ? { refs: d.evidenceRefs, subject: d.subject, sources: d.sources } : { refs: d.evidenceRefs, subject: d.subject });

/** The stored sources of a draft: a list of {id, text} strings, or undefined when none were stored or the value is not that shape. */
export function sourcesOf(ev: unknown): SourceItem[] | undefined {
  const list = Array.isArray(ev) ? undefined : (ev as { sources?: unknown } | null)?.sources;
  if (!Array.isArray(list)) return undefined;
  const out: SourceItem[] = [];
  for (const x of list) {
    const o = (x ?? {}) as Record<string, unknown>;
    if (typeof o.id === "string" && typeof o.text === "string") out.push({ id: o.id, text: o.text });
  }
  return out;
}

function toDraft(r: Row): Draft {
  const ev = parseJson(r.evidence_refs);
  const refs = Array.isArray(ev) ? ev : ((ev as { refs?: unknown[] } | null)?.refs ?? []);
  const subject = Array.isArray(ev) ? null : ((ev as { subject?: string | null } | null)?.subject ?? null);
  const sources = sourcesOf(ev);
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
    simulated: r.simulated === true,
    ...(sources ? { sources } : {}),
    // Present whenever the row was read with COLS (migration 0038); a row without them leaves the fields out.
    ...(r.origin !== undefined ? { origin: isOrigin(r.origin) ? r.origin : "manual" } : {}),
    ...(r.campaign_id !== undefined ? { campaignId: r.campaign_id == null ? null : String(r.campaign_id) } : {}),
    ...(r.sent_confirmed_at !== undefined ? { sentConfirmedAt: r.sent_confirmed_at == null ? null : iso(r.sent_confirmed_at) } : {}),
  };
}

const SET_CLAUSE = "body = $3, evidence_refs = $4::jsonb, status = $5, blocked_reason = $6, approved_by = $7::uuid, handed_over_at = $8::timestamptz";
const setParams = (d: Draft): unknown[] => [d.body, packEvidence(d), d.status, d.blockedReason, d.approvedBy, d.handedOverAt];

/**
 * The draft's audit row (CR1-R3.1): ids, status, channel, purpose and the fixed blocked reason. The body and subject are message
 * text and never go in; recordAudit masks personal keys as a second guard.
 */
async function auditDraft(tx: TxClient, d: Draft, audit: DraftAudit, before: DraftStatus | null): Promise<void> {
  if (audit.ctx.workspaceId !== d.workspaceId) throw new Error("the audit row and the draft are in different workspaces");
  await recordAudit(tx, audit.ctx, {
    actor: audit.actor,
    action: audit.action,
    entity: "draft",
    entityId: d.id,
    before: before === null ? null : { status: before },
    after: {
      status: d.status,
      person: identityUuid(d.workspaceId, d.personId),
      channel: d.channel,
      purpose: d.purpose,
      reason: d.blockedReason,
      // CR2-R9.4: the create row names where the draft came from.
      ...(before === null ? { origin: d.origin ?? "manual" } : {}),
    },
  });
}

export function createPgDraftStore(client: TxClient): DraftStore {
  return {
    insert: (d, audit) =>
      withWorkspace(client, d.workspaceId, async (tx) => {
        await tx.query(
          `INSERT INTO drafts (id, workspace_id, created_at, person_id, channel, purpose, body, evidence_refs, status, blocked_reason, approved_by, handed_over_at, simulated, origin, campaign_id)
           VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4::uuid, $5, $6, $7, $8::jsonb, $9, $10, $11::uuid, $12::timestamptz, $13, $14, $15::uuid)`,
          [
            d.id,
            d.workspaceId,
            d.createdAt,
            identityUuid(d.workspaceId, d.personId),
            d.channel,
            d.purpose,
            d.body,
            packEvidence(d),
            d.status,
            d.blockedReason,
            d.approvedBy,
            d.handedOverAt,
            d.simulated === true,
            d.origin ?? "manual",
            d.campaignId ?? null,
          ],
        );
        await auditDraft(tx, d, audit, null);
      }),
    get: (ws, id) =>
      withWorkspace(client, ws, async (tx) => {
        const rows = rowsOf(await tx.query(`SELECT ${COLS} FROM drafts WHERE id = $1::uuid AND workspace_id = $2::uuid`, [id, ws]));
        return rows[0] ? toDraft(rows[0]) : null;
      }),
    save: (d, audit) =>
      withWorkspace(client, d.workspaceId, async (tx) => {
        const r = await tx.query(`UPDATE drafts SET ${SET_CLAUSE} WHERE id = $1::uuid AND workspace_id = $2::uuid`, [d.id, d.workspaceId, ...setParams(d)]);
        if (countOf(r) !== 1) throw new Error("draft not found");
        await auditDraft(tx, d, audit, null);
      }),
    saveIf: (d, expected, audit) =>
      withWorkspace(client, d.workspaceId, async (tx) => {
        const r = await tx.query(
          `UPDATE drafts SET ${SET_CLAUSE} WHERE id = $1::uuid AND workspace_id = $2::uuid AND status = $9`,
          [d.id, d.workspaceId, ...setParams(d), expected],
        );
        // A lost race wrote nothing, so it records nothing.
        if (countOf(r) !== 1) return false;
        await auditDraft(tx, d, audit, expected);
        return true;
      }),
    forPerson: (ws, personId) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(await tx.query(`SELECT ${COLS} FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY created_at, id`, [ws, identityUuid(ws, personId)])).map(toDraft),
      ),
  };
}
