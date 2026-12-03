// Postgres adapters for Expo_Mode captures (tasks 21.3 to 21.5). RLS scopes every query to the workspace.
// Capture modes (CR-01 tasks 50.2 and 50.3, migration 0033): a badge capture is stored with its contact and no photo; a capture
// with a voice note is stored with the recording and enqueues capture_voice (src/modules/capture/voice-pg-store.ts) in the same
// transaction as the capture.
// Plan limits (CR-01 task 63.2; CR1-R56.3, CR1-R56.6, CR1-R56.7, CR1-P11): a new capture is counted on captures_month and its
// photo and recording on storage_mb, in the transaction that stores it, and is never refused for a limit (countAlways). Both
// keys are soft by OD-Z = A; the use past a limit is recorded as overage. A capture sent again counts nothing.
// CR-02 W1-E5 (CR2-R12.5): finishCapture can keep the photo of a capture with no readable name (fields.review "no_name") for
// review, and a minor's guardian contact with it. reviewNamelessCapture records the member's review: the name typed (the job
// runs again to make the person) or the card removed; either way the photo is deleted in that transaction.
// CR-02 W2-E6 (CR2-R22.2): insertCapture is the upsert's body, inside the caller's transaction, so a card batch upload
// (src/modules/cards/batch-pg.ts) stores each card as an ordinary capture with its batch_id, through the same counting,
// enqueue and audit row.
// CR-02 W2-E7 (CR2-R23.2): finishCapture keeps a person already linked to the capture (COALESCE), so the job never undoes the
// booth handshake's link. No review path needs to reset it: a capture kept for review or a failed read finishes with no person,
// and a named review (completeReview) or a minor's capture (recordMinor) sets the first one.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { countAlways } from "../../platform/limits/enforce.ts";
import { enqueue } from "../../platform/jobs/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { linkPersonOrganisation } from "../people/organisations.ts";
import { staged, type JobHandler } from "../../platform/jobs/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import { createKeyService } from "../../platform/keys/index.ts";
import { createLedger } from "../consent/ledger/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { createReceiptSigner } from "../consent/receipt/index.ts";
import { createBasisRecorder } from "../consent/gate/basis.ts";
import { ensurePublicPerson } from "../identity/pending-match-pg.ts";
import { createConsentGate } from "../consent/gate/index.ts";
import { createPgComposer } from "../drafts/compose-pg.ts";
import { GatewayError, runWithOrigin } from "../../platform/ai-gateway/index.ts";
import type { CardReader } from "../cards/reader.ts";
import type { ExtractedCard } from "../cards/index.ts";
import { now } from "../../platform/clock/index.ts";
import { createMinorPerson, createPgGuardianStore } from "../guardian/pg-store.ts";
import { asksAge } from "../../views/events.ts";
import { CAPTURE_QUEUE, MINOR_CAPTURE_WORDS, processCapture, reviewStateOf, type Agreement, type CaptureSource, type CaptureStore, type FollowUpInput, type NewCapture, type ProcessDeps, type ReviewedDetails, type StoredCapture } from "./index.ts";
import { asBadgeContact } from "../cards/badge-qr.ts";
import { voiceStatusOf, type VoiceStatus } from "./voice-note.ts";
import { CARD_PHOTO_UPLOAD } from "./index.ts";
import type { DirectUploads } from "../../platform/storage/direct-upload.ts";

/** The Worker queue that turns a capture's voice note into its note (src/modules/capture/voice.ts). */
export const VOICE_QUEUE = "capture_voice";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

async function offsetOf(tx: TxClient, ws: string): Promise<number> {
  return Number(rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0]?.clock_offset_days ?? 0);
}

/**
 * Stores one capture inside the caller's transaction (`tx` already scoped to the workspace) and enqueues capture_process (and
 * capture_voice for a voice note) in it. A repeat of the same client id stores nothing. `batchId` names the card batch the
 * capture came from (CR2-R22.2, migration 0044), whose guard trigger refuses a batch that is not confirmed or already full.
 */
export async function insertCapture(
  tx: TxClient,
  ws: string,
  memberId: string,
  c: NewCapture,
  batchId: string | null = null,
): Promise<{ id: string; created: boolean } | { unknownEvent: true } | { needsAge: true }> {
  const ev = rowsOf(await tx.query("SELECT id, kind FROM events WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, c.eventId]))[0];
  if (!ev) return { unknownEvent: true as const };
  // AC-R2.3, AC-R38.6: the age answer is required at a college fair and never kept anywhere else.
  const fair = asksAge(String(ev.kind));
  if (fair && c.adult === null) return { needsAge: true as const };
  const adult = fair ? c.adult : null;
  const guardianContact = adult === false ? c.guardianContact : null;
  // AC-R38.8: a minor's capture keeps no voice note (the sync drops it too; migration 0033 refuses it).
  const audio = adult === false ? null : c.audio;
  // With S3 the photo and the recording are objects in the bucket and the row keeps their keys (CR2-R37.1, migration 0048).
  const audioKey = adult === false ? null : (c.audioKey ?? null);
  const audioSize = audioKey ? (c.audioSize ?? null) : null;
  const imageKey = c.imageKey ?? null;
  const imageSize = imageKey ? (c.imageSize ?? null) : null;
  // The same capture again (AC-P7) is answered before anything is counted.
  const sent = rowsOf(await tx.query("SELECT id FROM captures WHERE workspace_id = $1::uuid AND client_capture_id = $2", [ws, c.clientCaptureId]))[0];
  if (sent) return { id: String(sent.id), created: false };
  const clockOffsetDays = await offsetOf(tx, ws);
  const at = now({ clockOffsetDays });
  const bytes = (c.image?.length ?? imageSize ?? 0) + (audio?.length ?? audioSize ?? 0);
  if (bytes > 0) await countAlways(tx, ws, "storage_mb", bytes / 1_048_576, at);
  const inserted = rowsOf(
    await tx.query(
      `INSERT INTO captures (workspace_id, event_id, client_capture_id, captured_by, captured_at, tag, agreement, note, image, image_type, started_at, saved_at,
         adult, guardian_contact, source, badge, audio, audio_type, voice_status, batch_id, image_key, image_bytes, audio_key, audio_bytes, fields)
       VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5::timestamptz, $6, $7, $8, $9, $10, $11::timestamptz, $12::timestamptz, $13, $14, $15, $16::jsonb, $17, $18, $19, $20::uuid, $21, $22::integer, $23, $24::integer, $25::jsonb)
       ON CONFLICT (workspace_id, client_capture_id) DO NOTHING RETURNING id`,
      [
        ws, c.eventId, c.clientCaptureId, memberId, c.capturedAt, c.tag, c.agreement, c.note, c.image ? Buffer.from(c.image) : null, c.image || imageKey ? c.imageType : null, c.startedAt, c.savedAt, adult, guardianContact,
        c.source, c.badge ? JSON.stringify(c.badge) : null, audio ? Buffer.from(audio) : null, audio || audioKey ? c.audioType : null, audio || audioKey ? "waiting" : null, batchId,
        imageKey, imageSize, audioKey, audioSize,
        // CR2-R43.1: a photo with the back under the front; the capture job reads and merges both sides.
        JSON.stringify(c.sides === 2 && (c.image || imageKey) ? { sides: 2 } : {}),
      ],
    ),
  )[0];
  if (!inserted) {
    const row = rowsOf(await tx.query("SELECT id FROM captures WHERE workspace_id = $1::uuid AND client_capture_id = $2", [ws, c.clientCaptureId]))[0];
    return { id: String(row?.id), created: false };
  }
  const id = String(inserted.id);
  await countAlways(tx, ws, "captures_month", 1, at);
  await enqueue(tx, { workspaceId: ws, queue: CAPTURE_QUEUE, payload: { captureId: id, clockOffsetDays } }, `${CAPTURE_QUEUE}:${id}`);
  if (audio || audioKey) await enqueue(tx, { workspaceId: ws, queue: VOICE_QUEUE, payload: { captureId: id, clockOffsetDays } }, `${VOICE_QUEUE}:${id}`);
  await recordAudit(tx, { workspaceId: ws, clockOffsetDays }, {
    actor: memberId,
    action: "capture.sync",
    entity: "capture",
    entityId: id,
    before: null,
    // Kinds only: the badge's details and the recording stay out of the audit row (CR1-R3.3).
    after: {
      tag: c.tag, agreement: c.agreement, event: c.eventId, source: c.source,
      ...(audio || audioKey ? { voice_note: true } : {}), ...(imageKey || audioKey ? { stored_in: "s3" } : {}), ...(c.sides === 2 && (c.image || imageKey) ? { sides: 2 } : {}), ...(adult === null ? {} : { adult }), ...(batchId === null ? {} : { batch: batchId }),
    },
  });
  return { id, created: true };
}

/** `client` must support `scoped` (createPgTx(pool).client) so the insert and the enqueue are one transaction. */
export function createPgCaptureStore(client: TxClient): CaptureStore {
  return {
    upsert: (ws, memberId, c) => withWorkspace(client, ws, (tx) => insertCapture(tx, ws, memberId, c)),
  };
}

export interface CaptureRow {
  id: string;
  eventId: string;
  tag: string;
  agreement: Agreement;
  note: string | null;
  status: string;
  fields: Record<string, unknown>;
  simulated: boolean;
  capturedAt: string;
  personId: string | null;
  source: CaptureSource;
  /** The note's text came from the speech Simulator (a voice note), so it is labelled Simulated. */
  noteSimulated: boolean;
  voiceStatus: VoiceStatus | null;
  /** The card batch it came from (migration 0044), or null for an Expo Mode capture. */
  batchId?: string | null;
}

const sourceOf = (v: unknown): CaptureSource => (v === "badge_qr" ? "badge_qr" : "card_photo");

/** Captures of one Event, newest first, for the capture review list and the Event summary. The photo is never read here. */
export async function listCaptures(client: TxClient, ws: string, eventId: string, limit = 500): Promise<CaptureRow[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT id, event_id, tag, agreement, note, status, fields, simulated, captured_at, person_id, source, note_simulated, voice_status, batch_id FROM captures " +
          "WHERE workspace_id = $1::uuid AND event_id = $2::uuid ORDER BY captured_at DESC, id DESC LIMIT $3",
        [ws, eventId, limit],
      ),
    ).map((r) => ({
      id: String(r.id),
      eventId: String(r.event_id),
      tag: String(r.tag),
      agreement: String(r.agreement) as Agreement,
      note: r.note == null ? null : String(r.note),
      status: String(r.status),
      fields: r.fields && typeof r.fields === "object" ? (r.fields as Record<string, unknown>) : {},
      simulated: r.simulated === true,
      capturedAt: iso(r.captured_at),
      personId: r.person_id == null ? null : String(r.person_id),
      source: sourceOf(r.source),
      noteSimulated: r.note_simulated === true,
      voiceStatus: voiceStatusOf(r.voice_status),
      batchId: r.batch_id == null ? null : String(r.batch_id),
    })),
  );
}

/**
 * The capture job's last write (task 21.1 retention change). A card that was read keeps its photo and its regions (`card`,
 * migration 0019) until a member confirms it on /captures/[id]; every other outcome drops the photo now, as before.
 */
export async function finishCapture(tx: TxClient, ws: string, id: string, r: Parameters<ProcessDeps["finish"]>[2]): Promise<void> {
  const card = r.status === "done" && r.card ? JSON.stringify(r.card) : null;
  const keep = r.keepPhoto === true;
  await tx.query(
    // guardian_contact goes, except on a minor's capture kept for review (CR2-R12.5): otherwise it lives on the Guardian_Request
    // (0032). badge goes in every case: once read, a badge's details live in card and fields only (0033).
    // The photo stays with a card kept for its review, or with a capture with no readable name (keepPhoto, CR2-R12.5).
    // CR2-R23.2 (W2-E7): a person already on the capture is kept. The booth handshake (src/views/public-store.ts claim) links
    // the visitor's own person when they answer before the card is read, and the job's later finish must not replace it.
    // CR2-R43.1: fields.sides (set by the sync) outlives every outcome, so the review knows the photo holds both sides.
    "UPDATE captures SET status = $3, fields = $4::jsonb || CASE WHEN captures.fields ? 'sides' THEN jsonb_build_object('sides', captures.fields -> 'sides') ELSE '{}'::jsonb END, person_id = COALESCE(person_id, $5::uuid), simulated = $6, card = $7::jsonb, " +
      "guardian_contact = CASE WHEN $8::boolean THEN guardian_contact ELSE NULL END, badge = NULL, " +
      "image = CASE WHEN $7::jsonb IS NULL AND NOT $8::boolean THEN NULL ELSE image END, image_type = CASE WHEN $7::jsonb IS NULL AND NOT $8::boolean THEN NULL ELSE image_type END " +
      "WHERE workspace_id = $1::uuid AND id = $2::uuid",
    [ws, id, r.status, JSON.stringify(r.fields), r.personId, r.simulated, card, keep],
  );
}

/** What a member did on the review of a capture with no readable name (CR2-R12.5). A minor's review takes a name only. */
export type NamelessReview = { action: "name"; details: ReviewedDetails } | { action: "remove" };

/**
 * Records a member's review of a capture kept because no name could be read (CR2-R12.5, CR2-P5), in one transaction:
 *   * "name": the typed details wait in fields.reviewed (a minor's phone and email are never kept), fields.review becomes
 *     "naming", and capture_process is enqueued again to make the person (a basis per channel, or the minor's guardian path);
 *   * "remove": nothing is kept; fields.review becomes "discarded", and the guardian contact goes too.
 * Either way the photo and the read card are deleted, reviewed_at is set, and one audit row names the action and which details
 * were typed (never their values). "gone" when the capture is not waiting for this review.
 */
export async function reviewNamelessCapture(
  client: TxClient,
  ctx: { workspaceId: string; clockOffsetDays: number },
  id: string,
  memberId: string,
  review: NamelessReview,
): Promise<"done" | "gone"> {
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(await tx.query("SELECT fields, reviewed_at FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, id]))[0];
    const fields = r && typeof r.fields === "object" && r.fields !== null ? (r.fields as Record<string, unknown>) : typeof r?.fields === "string" ? (JSON.parse(r.fields) as Record<string, unknown>) : {};
    if (!r || r.reviewed_at != null || reviewStateOf(fields) !== "no_name") return "gone";
    const minor = fields.minor === true;
    const at = now(ctx).toISOString();
    let patch: Record<string, unknown>;
    if (review.action === "name") {
      // CR2-P5: a minor's own contact is never stored, not even typed on the review.
      const details = minor ? { name: review.details.name, phone: null, email: null } : review.details;
      patch = { review: "naming", reviewed: details };
    } else {
      patch = minor ? { review: "discarded", guardian: MINOR_CAPTURE_WORDS.removed } : { review: "discarded", reason: "Removed on review. The photo was deleted." };
    }
    await tx.query(
      "UPDATE captures SET fields = fields || $3::jsonb, image = NULL, image_type = NULL, card = NULL, reviewed_at = $4::timestamptz, reviewed_by = $5::uuid, " +
        "guardian_contact = CASE WHEN $6::boolean THEN guardian_contact ELSE NULL END WHERE workspace_id = $1::uuid AND id = $2::uuid",
      [ws, id, JSON.stringify(patch), at, memberId, review.action === "name"],
    );
    if (review.action === "name") {
      await enqueue(tx, { workspaceId: ws, queue: CAPTURE_QUEUE, payload: { captureId: id, clockOffsetDays: ctx.clockOffsetDays } }, `${CAPTURE_QUEUE}:${id}:named`);
    }
    const typed = review.action === "name" ? (["name", "phone", "email"] as const).filter((k) => (minor && k !== "name" ? null : review.details[k]) !== null) : [];
    await recordAudit(tx, ctx, {
      actor: memberId,
      action: review.action === "name" ? "capture.review_name" : "capture.review_remove",
      entity: "capture",
      entityId: id,
      before: { review: "no_name" },
      after: { review: patch.review, typed_fields: typed, image_dropped: true, ...(minor ? { minor: true } : {}) },
    });
    return "done";
  });
}

export interface CaptureReviewRow {
  id: string;
  eventId: string;
  eventName: string;
  status: string;
  fields: Record<string, unknown>;
  /** The extracted card with each field's image region, or null once confirmed or when nothing was read. */
  card: ExtractedCard | null;
  hasImage: boolean;
  simulated: boolean;
  reviewedAt: string | null;
  /** The booth note, editable after sync (CR1-R15.2). */
  note: string | null;
  source: CaptureSource;
  noteSimulated: boolean;
  voiceStatus: VoiceStatus | null;
}

/** One capture for the card review screen. The photo bytes are not read here; the image route serves them. */
export async function loadCaptureForReview(client: TxClient, ws: string, id: string): Promise<CaptureReviewRow | null> {
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT c.id, c.event_id, e.name AS event_name, c.status, c.fields, c.card, (c.image IS NOT NULL OR c.image_key IS NOT NULL) AS has_image, c.simulated, c.reviewed_at, c.note, " +
          "c.source, c.note_simulated, c.voice_status " +
          "FROM captures c JOIN events e ON e.id = c.event_id AND e.workspace_id = c.workspace_id WHERE c.workspace_id = $1::uuid AND c.id = $2::uuid",
        [ws, id],
      ),
    )[0];
    if (!r) return null;
    const json = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);
    const fields = json(r.fields);
    const card = json(r.card);
    return {
      id: String(r.id),
      eventId: String(r.event_id),
      eventName: String(r.event_name),
      status: String(r.status),
      fields: fields && typeof fields === "object" ? (fields as Record<string, unknown>) : {},
      card: card && typeof card === "object" ? (card as ExtractedCard) : null,
      hasImage: r.has_image === true,
      simulated: r.simulated === true,
      reviewedAt: r.reviewed_at == null ? null : iso(r.reviewed_at),
      note: r.note == null ? null : String(r.note),
      source: sourceOf(r.source),
      noteSimulated: r.note_simulated === true,
      voiceStatus: voiceStatusOf(r.voice_status),
    };
  });
}

/**
 * A member edits a capture's booth note after it synced (CR1-R15.2, CR-U08, AC-R3.7b). The note and one audit row
 * `capture.note_edit` are written in one transaction. The audit row says only whether a note was there before and after and
 * its new length: the note can hold personal details, so its text never reaches the audit log. "same" writes nothing.
 * A note the member rewrote is theirs, so a Simulated voice note's label goes with the change (migration 0033).
 */
export async function updateCaptureNote(
  client: TxClient,
  ctx: { workspaceId: string; clockOffsetDays: number },
  id: string,
  memberId: string,
  note: string | null,
): Promise<"done" | "same" | "gone"> {
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(await tx.query("SELECT note FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, id]))[0];
    if (!r) return "gone";
    const before = r.note == null ? null : String(r.note);
    if (before === note) return "same";
    await tx.query("UPDATE captures SET note = $3, note_simulated = false WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id, note]);
    await recordAudit(tx, ctx, {
      actor: memberId,
      action: "capture.note_edit",
      entity: "capture",
      entityId: id,
      before: { had_note: before !== null },
      after: { has_note: note !== null, characters: note === null ? 0 : note.length },
    });
    return "done";
  });
}

/**
 * The kept photo of one capture, for the members-only image route. Null once the card is confirmed. A photo in S3 (CR2-R37.1)
 * comes back as a stream within the photo limit, so the route passes it on without holding it; `uploads` is null without S3.
 */
export async function readCaptureImage(
  client: TxClient,
  ws: string,
  id: string,
  uploads: DirectUploads | null = null,
): Promise<{ bytes: Uint8Array | ReadableStream<Uint8Array>; type: "jpeg" | "png" } | null> {
  const r = await withWorkspace(client, ws, async (tx) =>
    rowsOf(await tx.query("SELECT image, image_key, image_type FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid AND (image IS NOT NULL OR image_key IS NOT NULL)", [ws, id]))[0],
  );
  if (!r) return null;
  const type = r.image_type === "png" ? "png" : "jpeg";
  if (r.image instanceof Uint8Array) return { bytes: r.image, type };
  if (typeof r.image_key !== "string" || !uploads) return null;
  const opened = await uploads.open(ws, CARD_PHOTO_UPLOAD, r.image_key);
  return opened ? { bytes: opened.body, type } : null;
}

/**
 * A member confirms the card (task 21.1): the corrected fields are saved over the read ones, the photo and the regions are
 * dropped (AC-R29.5a), the person made from the card is linked to its organisation (CR1-R7.1), and one audit row names the
 * fields that changed (not their values). Only a read, unconfirmed card.
 */
export async function confirmCardReview(
  client: TxClient,
  ctx: { workspaceId: string; clockOffsetDays: number },
  id: string,
  memberId: string,
  corrected: Record<string, unknown>,
  changed: string[],
): Promise<"done" | "gone" | "reviewed"> {
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(await tx.query("SELECT status, reviewed_at, person_id, fields->>'review' AS review FROM captures WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE", [ws, id]))[0];
    // A capture with no readable name is reviewed by naming it (reviewNamelessCapture), never confirmed as it is (CR2-R12.5).
    if (!r || r.status !== "done" || r.review != null) return "gone";
    if (r.reviewed_at != null) return "reviewed";
    await tx.query(
      "UPDATE captures SET fields = fields || $3::jsonb, image = NULL, image_type = NULL, card = NULL, reviewed_at = $4::timestamptz, reviewed_by = $5::uuid " +
        "WHERE workspace_id = $1::uuid AND id = $2::uuid",
      [ws, id, JSON.stringify(corrected), now(ctx).toISOString(), memberId],
    );
    // The member confirmed this card, so its organisation replaces the one the person held (CR1-R7.1). A cleared one changes nothing.
    const organisation = typeof corrected.organisation === "string" ? corrected.organisation : null;
    const organisationId = r.person_id == null ? null : await linkPersonOrganisation(tx, ws, String(r.person_id), organisation, { keepHeld: false });
    await recordAudit(tx, ctx, {
      actor: memberId,
      action: "capture.review_confirm",
      entity: "capture",
      entityId: id,
      before: { status: "done" },
      after: { reviewed: true, changed_fields: changed, image_dropped: true, ...(organisationId === null ? {} : { organisation_id: organisationId }) },
    });
    return "done";
  });
}

export interface CaptureJobOptions {
  client: TxClient;
  gateway: Pick<Gateway, "run" | "runTagged">;
  masterKey: string;
  /** The Card_Reader: Bedrock vision when live, the Vision Simulator (labelled Simulated) in Sandbox_Mode. */
  reader: CardReader;
  /** APP_BASE_URL, for the receipt link in each follow-up draft's footer. */
  appBaseUrl: string;
  /** Late-bound: direct uploads on the storage port compose selected, or null without S3 (CR2-R37.1). */
  uploads?: () => DirectUploads | null;
}

type StepFn = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

/** The Worker's capture_process handler (task 21.3). */
export function captureHandlers(o: CaptureJobOptions): Record<string, JobHandler> {
  const keys = createKeyService(o.masterKey);
  const consent = createPgConsentStore(o.client);
  const ledger = createLedger({ store: consent });
  const gate = createConsentGate({ store: consent });
  const guardians = createPgGuardianStore(o.client, { masterKey: o.masterKey });
  // CR2-R9.5: the follow-up goes through composeDraft's core on the job's own client (src/modules/drafts/compose-pg.ts): the
  // gate for its purpose and channel, the injection and number checks, origin "expo". A refusal stores no draft (CR2-P2).
  const compose = createPgComposer({ client: o.client, appBaseUrl: o.appBaseUrl });
  // CR-02 W3-L1: in the Worker the draft's AI call is a job step (no transaction open, the text kept for a retry) and the draft
  // is stored once for the job; called outside a job, both run directly.
  const followUpWith = (run: { step: StepFn; once: StepFn }) => async (_ws: string, f: FollowUpInput, ctx: { workspaceId: string; clockOffsetDays: number }): Promise<string> => {
    const allowed = await gate.allow({ personId: f.personId, purpose: "follow_up", channel: f.channel }, ctx);
    if (!allowed.allowed) return "No follow-up drafted: they agreed to updates, not to a follow-up.";
    const sources = [
      { id: "fact:person", text: f.name },
      { id: "fact:event", text: f.eventName },
      ...(f.organisation ? [{ id: "fact:organisation", text: f.organisation }] : []),
    ];
    const written = await run.step("follow_up_text", async () => {
      try {
        const r = await runWithOrigin<{ body: string; evidence_refs: string[] }>(o.gateway, "follow_up_draft", { sources }, ctx);
        return { ok: true as const, out: r.output, simulated: r.simulated };
      } catch (e) {
        // A refused or unusable draft leaves the capture read; budget and provider failures retry the job.
        if (e instanceof GatewayError && e.code !== "budget" && e.code !== "provider") return { ok: false as const };
        throw e;
      }
    });
    if (!written.ok) return "No follow-up drafted: the draft did not pass its checks.";
    // Simulated when either port was a Simulator: the vision port that read the card or the text port that wrote the draft.
    const simulated = f.simulated || written.simulated;
    const r = await run.once("follow_up_draft", () =>
      compose(
        { personId: f.personId, purpose: "follow_up", channel: f.channel, origin: "expo", body: written.out.body, subject: `Following up from ${f.eventName}`, evidenceRefs: written.out.evidence_refs, simulated, sources },
        ctx,
      ),
    );
    return r.ok ? "Follow-up drafted: waiting on the Approval desk." : r.blocked.message;
  };
  const followUp = followUpWith({ step: (_name, fn) => fn(), once: (_name, fn) => fn() });
  const deps: ProcessDeps = {
    gateway: o.gateway,
    readCard: (image, ctx) => o.reader.read(image, ctx),
    followUp,
    load: (ws, id) =>
      withWorkspace(o.client, ws, async (tx): Promise<StoredCapture | null> => {
        const r = rowsOf(
          await tx.query(
            "SELECT c.id, c.agreement, c.captured_by, c.captured_at, c.image, c.image_key, c.status, coalesce(e.notice_version, 'v1') AS notice_version, e.name AS event_name, " +
              "c.event_id, c.adult, c.guardian_contact, c.badge, c.fields, c.person_id FROM captures c JOIN events e ON e.id = c.event_id WHERE c.workspace_id = $1::uuid AND c.id = $2::uuid",
            [ws, id],
          ),
        )[0];
        if (!r) return null;
        // A photo in S3 (CR2-R37.1) is read with the photo limit; one that is gone (the 7-day rule) reads as no photo.
        let image: Uint8Array | null = r.image instanceof Uint8Array ? r.image : null;
        if (!image && typeof r.image_key === "string") {
          const uploads = o.uploads?.();
          if (!uploads) throw new Error("this capture's photo is in S3, but the Worker has no S3 storage");
          const got = await uploads.read(ws, CARD_PHOTO_UPLOAD, r.image_key);
          image = got.ok ? got.bytes : null;
        }
        return {
          id: String(r.id),
          workspaceId: ws,
          agreement: String(r.agreement) as Agreement,
          capturedBy: r.captured_by == null ? null : String(r.captured_by),
          capturedAt: iso(r.captured_at),
          image,
          status: String(r.status),
          noticeVersion: String(r.notice_version),
          eventName: String(r.event_name),
          eventId: String(r.event_id),
          adult: typeof r.adult === "boolean" ? r.adult : null,
          guardianContact: typeof r.guardian_contact === "string" ? r.guardian_contact : null,
          // Checked again on the way out of the database: only a contact with a name, organisation, phone or email is read.
          badge: asBadgeContact(typeof r.badge === "string" ? JSON.parse(r.badge) : r.badge),
          fields: r.fields && typeof r.fields === "object" ? (r.fields as Record<string, unknown>) : typeof r.fields === "string" ? (JSON.parse(r.fields) as Record<string, unknown>) : null,
          personId: r.person_id == null ? null : String(r.person_id),
        };
      }),
    // CR-02 W3-C8 (CR2-R34.1): a card whose email or phone someone holds makes a new person and a pending match on /review.
    ensurePerson: async (ws, p, by) => {
      const made = await ensurePublicPerson(o.client, ws, p, { via: "card_capture", actor: by.actor, ctx: by.ctx });
      return { personId: made.personId, pending: made.pending };
    },
    recordBasis: async (ws, b, ctx) => {
      const keyId = String(rowsOf(await withWorkspace(o.client, ws, (tx) => tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [ws])))[0]?.signing_key_id);
      const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId: keyId }), ledger, store: consent });
      const input = { personId: b.personId, channel: b.channel, capturedBy: b.capturedBy, noticeVersion: b.noticeVersion, personal: b.personal };
      if (b.agreement === "card_given") await recorder.recordCardGiven(input, ctx);
      else await recorder.recordStaffVerbal(input, ctx);
    },
    finish: (ws, id, r) => withWorkspace(o.client, ws, (tx) => finishCapture(tx, ws, id, r)),
    // AC-R38.6: the minor, their Guardian_Request and the capture's outcome in one transaction, so a retried job finds the
    // capture done and makes no second person.
    recordMinor: (ws, m, by) =>
      withWorkspace(o.client, ws, async (tx) => {
        const personId = await createMinorPerson(tx, ws, m.name, { actor: by.actor, action: "person.create_from_card" }, by.ctx);
        if (m.contact) await guardians.create(ws, { personId, eventId: m.eventId, contact: m.contact, actor: by.actor }, by.ctx);
        await finishCapture(tx, ws, m.captureId, { status: "done", fields: m.fields, personId, simulated: m.simulated, card: null });
        return personId;
      }),
  };
  return {
    // Staged (CR-02 W3-L1, CR2-R36.1): the card reading, the extraction and the follow-up's text are AI steps with no
    // transaction open; every write is a short transaction (the person and receipts, and the draft, once per job), and the
    // capture's status, set last, makes a later run of the job skip it.
    [CAPTURE_QUEUE]: staged(async (job, scope) => {
      const id = job.payload.captureId;
      if (typeof id !== "string") throw new Error("capture job needs a captureId");
      const ctx = { workspaceId: job.workspaceId, clockOffsetDays: typeof job.payload.clockOffsetDays === "number" ? job.payload.clockOffsetDays : 0 };
      const step: StepFn = (name, fn) => scope.step(name, fn);
      const once: StepFn = (name, fn) => scope.once(name, () => fn());
      await processCapture({ ...deps, step, once, followUp: followUpWith({ step, once }) }, job.workspaceId, id, ctx);
    }),
  };
}
