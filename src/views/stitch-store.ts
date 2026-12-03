// Postgres reader for the Stitch_Board and the Audit lens on /people/[id] (CR-01 tasks 25.1 and 27.1: CR1-R33.2, CR1-R35.3).
// Reads only; RLS scopes every query to the workspace. Build it on workspaceClient() (a createPgTx client): each withWorkspace
// below is one short transaction on one connection. The Consent_Gate runs after the read has closed, as in today-store.ts.
// What is read, for the person and everyone merged into them (applied merges, followed through chains):
// - the chat windows and mail threads their interactions point at (a chat where they are only named keeps the naming lines);
// - the facts read from those items, and facts held on the person (promise_due, a seeded price), with AI purpose and model;
//   a promise_due row takes its provenance from the promise it was worked out from;
// - their newest read card capture (regions, saved fields, whether the photo is still kept);
// - their consent receipts with the ledger seqs, the merges, and their open deal.
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import { createConsentGate } from "../modules/consent/gate/index.ts";
import { createPgConsentStore } from "../modules/consent/ledger/pg-store.ts";
import type { ExtractedCard } from "../modules/cards/index.ts";
import type { Basis, Channel, ConsentPurpose, Method } from "../modules/consent/types.ts";
import type { VerifyResult } from "../modules/consent/verifier/index.ts";
import { now } from "../platform/clock/index.ts";
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import type { AuditRecord, CardRecord, ConversationItemRecord, DealRecord, FactRecord, ReceiptRecord, StitchRecord } from "./stitch.ts";
import { MERGE_COLS, toMergeRecord } from "./unstitch-store.ts";
import type { MergeSnapshotRecord } from "./unstitch.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v == null ? null : iso(v));
const str = (v: unknown): string | null => (v == null ? null : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/** At most this many conversation items and facts are read for one board; the board shows four sources and eight facts. */
export const STITCH_ITEM_LIMIT = 60;
export const STITCH_FACT_LIMIT = 400;
/** Characters of each item's text read; a window of 150 messages fits well inside. */
export const STITCH_TEXT_CHARS = 60_000;
export const AUDIT_ROW_LIMIT = 20;

const PURPOSES = new Set(["follow_up", "marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"]);

/** captures.card as an ExtractedCard, or null when it is missing or not the stored shape. */
export function asCard(v: unknown): ExtractedCard | null {
  const c = json(v) as Partial<ExtractedCard> | null;
  if (!c || typeof c !== "object" || !Array.isArray(c.phones) || !Array.isArray(c.emails) || !Array.isArray(c.other)) return null;
  return c as ExtractedCard;
}

/** captures.fields as plain strings (name, title, organisation, phone, email, website). */
export function asFields(v: unknown): Record<string, string> {
  const f = json(v);
  const out: Record<string, string> = {};
  if (f && typeof f === "object" && !Array.isArray(f)) for (const [k, x] of Object.entries(f as Record<string, unknown>)) if (typeof x === "string") out[k] = x;
  return out;
}

/** `event:<uuid>;...` evidence of a booth receipt gives its event id. */
const eventIdOf = (evidence: string | null): string | null => {
  const m = evidence ? /^event:([0-9a-f-]{36})(;|$)/i.exec(evidence) : null;
  return m && UUID.test(m[1]!) ? m[1]!.toLowerCase() : null;
};

export async function loadStitch(client: TxClient, ws: string, personId: string): Promise<StitchRecord | null> {
  if (!UUID.test(personId)) return null;
  const ctx = await loadWorkspaceContext(client, ws);
  const read = await withWorkspace(client, ws, async (tx) => {
    const p = rowsOf(
      await tx.query(
        "SELECT p.id, p.display_name, p.status, p.minor_flag, o.name AS org FROM people p " +
          "LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
        [ws, personId],
      ),
    )[0];
    if (!p) return null;
    const joined = rowsOf(
      await tx.query(
        "WITH RECURSIVE joined(id) AS (SELECT $2::uuid UNION SELECT m.merged_person_id FROM merges m JOIN joined j ON m.survivor_person_id = j.id " +
          "WHERE m.workspace_id = $1::uuid AND m.status = 'applied') SELECT id FROM joined",
        [ws, personId],
      ),
    ).map((r) => String(r.id).toLowerCase());

    // Items the person's interactions point at; a mention-only item keeps the messages that name them.
    const links = rowsOf(
      await tx.query(
        "SELECT i.source_item_id, bool_and(i.direction = 'mention') AS mention_only, " +
          "array_agg(i.summary ORDER BY i.occurred_at, i.id) FILTER (WHERE i.direction = 'mention' AND i.summary IS NOT NULL) AS mentions " +
          "FROM interactions i WHERE i.workspace_id = $1::uuid AND i.person_id = ANY($2::uuid[]) AND i.source_item_id IS NOT NULL GROUP BY i.source_item_id",
        [ws, joined],
      ),
    );
    const mentionOf = new Map(links.map((r) => [String(r.source_item_id).toLowerCase(), r.mention_only === true ? ((r.mentions as unknown[] | null) ?? []).map(String) : null]));
    const itemRows = rowsOf(
      await tx.query(
        "SELECT s.id, s.kind, s.occurred_at, left(s.text, $4) AS text, s.raw_ref FROM source_items s WHERE s.workspace_id = $1::uuid AND s.kind IN ('chat_window', 'mail_thread') " +
          "AND (s.id = ANY($2::uuid[]) OR replace(s.id::text, '-', '') IN (SELECT f.source_ref FROM facts f WHERE f.workspace_id = $1::uuid AND f.person_id = ANY($3::uuid[]) AND f.source_ref IS NOT NULL) " +
          "OR s.id::text IN (SELECT f.source_ref FROM facts f WHERE f.workspace_id = $1::uuid AND f.person_id = ANY($3::uuid[]) AND f.source_ref IS NOT NULL)) " +
          "ORDER BY s.occurred_at DESC NULLS LAST, s.id LIMIT $5",
        [ws, [...mentionOf.keys()], joined, STITCH_TEXT_CHARS, STITCH_ITEM_LIMIT],
      ),
    );
    const items: ConversationItemRecord[] = itemRows.map((r) => ({
      id: String(r.id).toLowerCase(),
      kind: r.kind === "mail_thread" ? "mail" : "whatsapp",
      occurredAt: isoOrNull(r.occurred_at),
      text: r.text == null ? "" : String(r.text),
      rawRef: str(r.raw_ref),
      mentions: mentionOf.get(String(r.id).toLowerCase()) ?? null,
    }));
    const refs = items.flatMap((i) => [i.id, i.id.replace(/-/g, "")]);

    const facts: FactRecord[] = rowsOf(
      await tx.query(
        "SELECT f.id, f.kind, f.value #>> '{}' AS value, f.quote, f.source_ref, f.confidence_label, f.status, f.simulated, f.ai_purpose, f.ai_model, " +
          "pr.ai_purpose AS promise_purpose, pr.ai_model AS promise_model, pr.simulated AS promise_simulated FROM facts f " +
          "LEFT JOIN LATERAL (SELECT p.ai_purpose, p.ai_model, p.simulated FROM facts p WHERE p.workspace_id = f.workspace_id AND p.kind = 'promise' " +
          "AND p.source_ref = f.source_ref AND p.quote = f.quote ORDER BY p.ord LIMIT 1) pr ON f.kind = 'promise_due' " +
          "WHERE f.workspace_id = $1::uuid AND f.status <> 'rejected' AND f.kind NOT IN ('identity_person', 'identity_proposal') " +
          "AND (f.person_id = ANY($2::uuid[]) OR f.source_ref = ANY($3::text[])) ORDER BY f.ord LIMIT $4",
        [ws, joined, refs, STITCH_FACT_LIMIT],
      ),
    ).map((r) => {
      const due = r.kind === "promise_due";
      return {
        id: String(r.id),
        kind: String(r.kind),
        value: r.value == null ? "" : String(r.value),
        quote: str(r.quote),
        sourceRef: str(r.source_ref),
        confidence: r.confidence_label === "high" || r.confidence_label === "medium" || r.confidence_label === "low" ? r.confidence_label : null,
        status: r.status === "confirmed" ? "confirmed" : "proposed",
        simulated: r.simulated === true,
        aiPurpose: str(due ? r.promise_purpose : r.ai_purpose),
        aiModel: str(due ? r.promise_model : r.ai_model),
      };
    });

    const c = rowsOf(
      await tx.query(
        "SELECT c.id, c.fields, c.card, (c.image IS NOT NULL OR c.image_key IS NOT NULL) AS has_photo, c.simulated, c.reviewed_at, c.captured_at, c.source, e.name AS event_name FROM captures c " +
          "LEFT JOIN events e ON e.id = c.event_id AND e.workspace_id = c.workspace_id " +
          "WHERE c.workspace_id = $1::uuid AND c.person_id = ANY($2::uuid[]) AND c.status = 'done' ORDER BY c.captured_at DESC, c.id DESC LIMIT 1",
        [ws, joined],
      ),
    )[0];
    const card: CardRecord | null = c
      ? {
          captureId: String(c.id),
          source: c.source === "badge_qr" ? "badge_qr" : "card_photo",
          eventName: str(c.event_name),
          capturedAt: iso(c.captured_at),
          card: asCard(c.card),
          fields: asFields(c.fields),
          hasPhoto: c.has_photo === true,
          simulated: c.simulated === true,
          reviewedAt: isoOrNull(c.reviewed_at),
        }
      : null;

    // Receipts are held on the person themself, as the Consent_Gate reads them (receiptsForPerson).
    const receiptRows = rowsOf(
      await tx.query("SELECT id, purpose, channel, basis, method, key_id, captured_at, evidence_ref FROM consent_receipts WHERE workspace_id = $1::uuid AND person_id = $2::uuid ORDER BY captured_at, id", [ws, personId]),
    ).filter((r) => PURPOSES.has(String(r.purpose)));
    const events = receiptRows.length
      ? rowsOf(await tx.query("SELECT receipt_id, seq, kind FROM consent_events WHERE workspace_id = $1::uuid AND receipt_id = ANY($2::uuid[]) ORDER BY seq", [ws, receiptRows.map((r) => String(r.id))]))
      : [];
    const eventIds = [...new Set(receiptRows.map((r) => eventIdOf(str(r.evidence_ref))).filter((x): x is string => x !== null))];
    const eventNames = new Map(
      eventIds.length ? rowsOf(await tx.query("SELECT id, name FROM events WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[])", [ws, eventIds])).map((r) => [String(r.id).toLowerCase(), String(r.name)] as const) : [],
    );
    const purposeOf = new Map(receiptRows.map((r) => [String(r.id), String(r.purpose)]));
    const withdrawnByPurpose = new Map<string, number>();
    for (const e of events) {
      if (e.kind !== "withdrawn") continue;
      const purpose = purposeOf.get(String(e.receipt_id)) ?? "";
      withdrawnByPurpose.set(purpose, Math.max(withdrawnByPurpose.get(purpose) ?? 0, Number(e.seq)));
    }
    const receipts: ReceiptRecord[] = receiptRows.map((r) => {
      const mine = events.filter((e) => String(e.receipt_id) === String(r.id));
      const granted = mine.find((e) => e.kind === "granted");
      const evidence = str(r.evidence_ref);
      const eventId = eventIdOf(evidence);
      return {
        id: String(r.id),
        purpose: String(r.purpose) as ConsentPurpose,
        channel: (r.channel === "email" ? "email" : "whatsapp") as Channel,
        basis: String(r.basis) as Basis,
        method: String(r.method) as Method,
        keyId: String(r.key_id),
        capturedAt: iso(r.captured_at),
        eventName: eventId ? (eventNames.get(eventId) ?? null) : null,
        note: r.method === "staff_verbal" && evidence && !eventId ? evidence : null,
        grantedSeq: granted ? Number(granted.seq) : null,
        purposeWithdrawnSeq: withdrawnByPurpose.get(String(r.purpose)) ?? null,
        seqs: mine.map((e) => Number(e.seq)),
      };
    });

    const merges = rowsOf(await tx.query(`SELECT ${MERGE_COLS} FROM merges WHERE workspace_id = $1::uuid ORDER BY created_at, id`, [ws]))
      .map(toMergeRecord)
      .filter((m): m is MergeSnapshotRecord => m !== null);

    const d = rowsOf(
      await tx.query(
        "SELECT value_minor, last_activity_at FROM opportunities WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND stage NOT IN ('won', 'lost') " +
          "ORDER BY last_activity_at DESC NULLS LAST, id LIMIT 1",
        [ws, joined],
      ),
    )[0];
    const deal: DealRecord | null = d ? { valueMinor: d.value_minor == null ? null : Number(d.value_minor), lastActivityAt: isoOrNull(d.last_activity_at) } : null;

    return { p, joined, items, facts, card, receipts, merges, deal };
  });
  if (!read) return null;

  const gate = createConsentGate({ store: createPgConsentStore(client) });
  const decisions: StitchRecord["gate"]["decisions"] = [];
  for (const channel of ["whatsapp", "email"] as const) {
    const d = await gate.allow({ personId, purpose: "follow_up", channel }, ctx);
    decisions.push({ channel, allowed: d.allowed, reason: d.allowed ? null : d.reason });
  }
  return {
    personId: personId.toLowerCase(),
    name: String(read.p.display_name),
    organisation: str(read.p.org),
    items: read.items,
    facts: read.facts,
    card: read.card,
    receipts: read.receipts,
    gate: { decisions, minor: read.p.minor_flag === true },
    merges: read.merges,
    joinedIds: read.joined,
    deal: read.deal,
    stallWindowDays: ctx.stallWindowDays,
    now: now(ctx).toISOString(),
  };
}

/**
 * The Audit lens's live data: the ledger check (the caller passes the verifier, which needs the workspace keys), the newest
 * audit rows naming this person, their merges, drafts or card, and when their last draft was written. Audit rows are masked
 * when written (recordAudit), and only the action, actor kind and time are read here.
 */
export async function loadStitchAudit(client: TxClient, ws: string, joinedIds: string[], verify: () => Promise<VerifyResult>): Promise<AuditRecord> {
  let checked: AuditRecord["verify"];
  try {
    const r = await verify();
    checked = r.ok ? { ok: true } : { ok: false, firstBreakSeq: r.firstBreakSeq };
  } catch {
    checked = null;
  }
  const read = await withWorkspace(client, ws, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        "SELECT a.created_at, a.actor, a.action, a.entity FROM audit_log a WHERE a.workspace_id = $1::uuid AND (a.entity_id = ANY($2::text[]) " +
          "OR a.entity_id IN (SELECT m.id::text FROM merges m WHERE m.workspace_id = $1::uuid AND (m.survivor_person_id = ANY($3::uuid[]) OR m.merged_person_id = ANY($3::uuid[]))) " +
          "OR a.entity_id IN (SELECT d.id::text FROM drafts d WHERE d.workspace_id = $1::uuid AND d.person_id = ANY($3::uuid[])) " +
          "OR a.entity_id IN (SELECT c.id::text FROM captures c WHERE c.workspace_id = $1::uuid AND c.person_id = ANY($3::uuid[]))) " +
          "ORDER BY a.created_at DESC, a.id DESC LIMIT $4",
        [ws, joinedIds, joinedIds, AUDIT_ROW_LIMIT],
      ),
    ).map((r) => ({ at: iso(r.created_at), actor: String(r.actor), action: String(r.action), entity: String(r.entity) }));
    const last = rowsOf(await tx.query("SELECT max(created_at) AS at FROM drafts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[])", [ws, joinedIds]))[0];
    return { rows, lastDraftAt: isoOrNull(last?.at) };
  });
  return { verify: checked, rows: read.rows, lastDraftAt: read.lastDraftAt };
}
