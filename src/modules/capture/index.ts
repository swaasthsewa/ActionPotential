// Expo_Mode capture sync and after-sync processing (tasks 21.2 to 21.4; AC-R3.4a, AC-R3.5, AC-R3.8, AC-R36.3, AC-R36.4, AC-R36.5).
// The browser keeps each Capture in IndexedDB with a client-generated id and sends it when online. The sync upserts on
// (workspace_id, client_capture_id), so a capture sent twice, or by two tabs at once, is stored once (AC-P7). After a new
// capture is stored, the capture_process Worker job reads the card, finds or creates the Person and records the basis:
// card_given for "they gave me their card for a follow-up", staff_verbal with the staff member and time for "they agreed
// verbally to updates", and nothing for "not asked" (AC-R36.5). A card that was read keeps its photo until a member confirms
// it on the card review screen (task 21.1); any other outcome drops the photo once read (AC-R29.5a).
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import { sniff } from "../upload/index.ts";
import { extractCard, type ExtractedCard } from "../cards/index.ts";
import type { CardReading } from "../cards/reader.ts";
import type { Channel } from "../consent/types.ts";
import { normaliseEmail, normalisePhone } from "../identity/index.ts";
import { validTiming } from "../../views/capture-timing.ts";

export const TAGS = ["hot", "warm", "cold"] as const;
export type Tag = (typeof TAGS)[number];
/** "Not asked" first, as the spec orders the answers (AC-R3.7a). */
export const AGREEMENTS = ["not_asked", "card_given", "staff_verbal"] as const;
export type Agreement = (typeof AGREEMENTS)[number];
export const AGREEMENT_LABELS: Record<Agreement, string> = {
  not_asked: "Not asked",
  card_given: "They gave me their card for a follow-up",
  staff_verbal: "They agreed verbally to updates",
};
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const CAPTURE_QUEUE = "capture_process";
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SyncInput {
  clientCaptureId: unknown;
  eventId: unknown;
  tag: unknown;
  agreement: unknown;
  note: unknown;
  capturedAt: unknown;
  /** When the phone's capture screen opened or its previous capture was saved, and when it saved this one (CR1-R43.2). */
  startedAt?: unknown;
  savedAt?: unknown;
  image: Uint8Array | null;
}

export interface NewCapture {
  clientCaptureId: string;
  eventId: string;
  tag: Tag;
  agreement: Agreement;
  note: string | null;
  capturedAt: string;
  /** Both set or both null: a pair that is missing, backwards or over 10 minutes apart is stored as no timing. */
  startedAt: string | null;
  savedAt: string | null;
  image: Uint8Array;
  imageType: "jpeg" | "png";
}

export type SyncRefusal = { ok: false; code: "invalid" | "image_missing" | "image_too_large" | "heic" | "not_image" | "unknown_event"; message: string };

export const SYNC_MESSAGES: Record<SyncRefusal["code"], string> = {
  invalid: "This capture is missing its tag or its answer. Open it in the list and save it again.",
  image_missing: "This capture has no photo. Take the photo again.",
  image_too_large: "This photo is over 10 MB. Take it again at a lower resolution.",
  heic: "This photo is in HEIC format, which cannot be read here. Set the camera to JPEG (Most Compatible) and take it again.",
  not_image: "This file is not a JPEG or PNG photo.",
  unknown_event: "This event was not found in your workspace.",
};

/** Checks one synced capture. Content is sniffed; the declared type is ignored (AC-R29.3). */
export function validateSync(i: SyncInput, nowIso: string): { ok: true; capture: NewCapture } | SyncRefusal {
  const bad = (code: SyncRefusal["code"]): SyncRefusal => ({ ok: false, code, message: SYNC_MESSAGES[code] });
  if (typeof i.clientCaptureId !== "string" || !CLIENT_ID.test(i.clientCaptureId)) return bad("invalid");
  if (typeof i.eventId !== "string" || !UUID.test(i.eventId)) return bad("unknown_event");
  if (!TAGS.includes(i.tag as Tag) || !AGREEMENTS.includes(i.agreement as Agreement)) return bad("invalid");
  if (!i.image || i.image.length === 0) return bad("image_missing");
  if (i.image.length > MAX_IMAGE_BYTES) return bad("image_too_large");
  const kind = sniff(i.image);
  if (kind === "heic") return bad("heic");
  if (kind !== "jpeg" && kind !== "png") return bad("not_image");
  const at = typeof i.capturedAt === "string" ? new Date(i.capturedAt) : new Date(Number.NaN);
  // A phone clock may be off; a time that does not parse or lies in the future is replaced by the server's time.
  const capturedAt = Number.isNaN(at.getTime()) || at.toISOString() > nowIso ? nowIso : at.toISOString();
  const note = typeof i.note === "string" && i.note.trim() !== "" ? i.note.trim().slice(0, 1000) : null;
  // The timing never refuses a capture: an implausible pair is dropped and the card is still stored (CR1-R43.2).
  const timing = validTiming(i.startedAt, i.savedAt);
  return {
    ok: true,
    capture: {
      clientCaptureId: i.clientCaptureId,
      eventId: i.eventId,
      tag: i.tag as Tag,
      agreement: i.agreement as Agreement,
      note,
      capturedAt,
      startedAt: timing?.startedAt ?? null,
      savedAt: timing?.savedAt ?? null,
      image: i.image,
      imageType: kind,
    },
  };
}

export interface CaptureStore {
  /** Inserts once per client id and enqueues capture_process in the same transaction; a repeat returns created: false. */
  upsert(ws: string, memberId: string, c: NewCapture): Promise<{ id: string; created: boolean } | { unknownEvent: true }>;
}

export async function syncCapture(store: CaptureStore, ws: string, memberId: string, i: SyncInput, nowIso: string): Promise<{ ok: true; id: string; duplicate: boolean } | SyncRefusal> {
  const v = validateSync(i, nowIso);
  if (!v.ok) return v;
  const r = await store.upsert(ws, memberId, v.capture);
  if ("unknownEvent" in r) return { ok: false, code: "unknown_event", message: SYNC_MESSAGES.unknown_event };
  return { ok: true, id: r.id, duplicate: !r.created };
}

// ---------- after-sync processing ----------

export interface StoredCapture {
  id: string;
  workspaceId: string;
  agreement: Agreement;
  capturedBy: string | null;
  capturedAt: string;
  image: Uint8Array | null;
  status: string;
  /** The Event's notice version, which the receipt records. */
  noticeVersion: string;
  /** The Event's name, for the follow-up draft. */
  eventName: string;
}

export interface CardFields {
  name: string | null;
  title: string | null;
  organisation: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
}

/** Thrown for a budget or provider failure, so the Worker retries the job with backoff instead of giving up on the card. */
export class CardReadRetry extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CardReadRetry";
  }
}

export interface FollowUpInput {
  personId: string;
  channel: Channel;
  name: string;
  organisation: string | null;
  eventName: string;
  /** The card was read by the Vision Simulator, so a draft made from it is Simulated too (CR1-R14.1). */
  simulated: boolean;
}

export interface ProcessDeps {
  gateway: Pick<Gateway, "run">;
  load(ws: string, id: string): Promise<StoredCapture | null>;
  /** The Card_Reader (src/modules/cards/reader.ts): Bedrock vision when live, the Vision Simulator in Sandbox_Mode. */
  readCard(image: Uint8Array, ctx: WorkspaceContext): Promise<CardReading>;
  /** Finds or creates the person and links the organisation; `by` names the capturing member (or "system") for the audit row. */
  ensurePerson(ws: string, p: { name: string; organisation: string | null; email: string | null; phone: string | null }, by: { actor: string; ctx: WorkspaceContext }): Promise<string>;
  recordBasis(ws: string, b: { personId: string; agreement: Exclude<Agreement, "not_asked">; channel: Channel; capturedBy: string; noticeVersion: string; personal: Record<string, string> }, ctx: WorkspaceContext): Promise<void>;
  /**
   * Task 21.5: writes a follow_up_draft for the person and puts it on the Approval_Desk, only when the Consent_Gate allows a
   * follow-up on that channel. Returns what happened, in plain words, for the capture review list.
   */
  followUp?(ws: string, f: FollowUpInput, ctx: WorkspaceContext): Promise<string>;
  /**
   * Stores the outcome. With a `card` (status done), the photo is kept with the card's regions until a member confirms the card
   * on /captures/[id] (task 21.1, AC-R4.5); without one the photo is dropped here (AC-R29.5a).
   */
  finish(ws: string, id: string, r: { status: "done" | "unreadable" | "not_a_card" | "failed"; fields: Record<string, unknown>; personId: string | null; simulated: boolean; card?: ExtractedCard | null }): Promise<void>;
}

export function cardFields(card: ExtractedCard): CardFields {
  return {
    name: card.name?.value ?? null,
    title: card.title?.value ?? null,
    organisation: card.organisation?.value ?? null,
    email: card.emails[0]?.value.toLowerCase() ?? null,
    phone: card.phones[0]?.value ?? null,
    website: card.website?.value ?? null,
  };
}

/** Idempotent: a capture already processed (image dropped, status set) is left as it is. */
export async function processCapture(deps: ProcessDeps, ws: string, id: string, ctx: WorkspaceContext): Promise<string> {
  const c = await deps.load(ws, id);
  if (!c || c.status !== "synced") return "skipped";
  if (!c.image) {
    await deps.finish(ws, id, { status: "failed", fields: { reason: "The photo was not kept, so the card could not be read." }, personId: null, simulated: false });
    return "failed";
  }
  const reading = await deps.readCard(c.image, ctx);
  if (!reading.ok) {
    if (reading.code === "budget" || reading.code === "provider") throw new CardReadRetry(reading.message);
    await deps.finish(ws, id, { status: "failed", fields: { reason: reading.message }, personId: null, simulated: false });
    return "failed";
  }
  const simulated = reading.simulated;
  if (reading.unreadable) {
    await deps.finish(ws, id, { status: "unreadable", fields: {}, personId: null, simulated });
    return "unreadable";
  }
  const out = await extractCard(deps.gateway as Gateway, { cardId: id, regions: reading.regions }, ctx);
  if (out.status !== "extracted") {
    const status = out.status === "failed" ? "failed" : out.status;
    await deps.finish(ws, id, { status, fields: out.status === "failed" ? { reason: `The card could not be read (${out.code}).` } : {}, personId: null, simulated });
    return status;
  }
  const f = cardFields(out.card);
  const fields: Record<string, unknown> = { ...f };
  let personId: string | null = null;
  // People are matched on the normalised forms (E.164 phone, lowercase email), as the Visitor_Form and the Identity_Resolver do;
  // a card's "+91 99999 01106" stored as written could not be matched or handed over to WhatsApp.
  const email = normaliseEmail(f.email);
  const phone = normalisePhone(f.phone);
  if (f.name && (email || phone)) {
    personId = await deps.ensurePerson(ws, { name: f.name, organisation: f.organisation, email, phone }, { actor: c.capturedBy ?? "system", ctx });
    if (c.agreement !== "not_asked" && c.capturedBy) {
      const channel: Channel = email ? "email" : "whatsapp";
      const personal: Record<string, string> = { name: f.name };
      if (email) personal.email = email;
      if (phone) personal.phone = phone;
      await deps.recordBasis(ws, { personId, agreement: c.agreement, channel, capturedBy: c.capturedBy, noticeVersion: c.noticeVersion, personal }, ctx);
      if (deps.followUp) fields.followUp = await deps.followUp(ws, { personId, channel, name: f.name, organisation: f.organisation, eventName: c.eventName, simulated }, ctx);
    }
  }
  await deps.finish(ws, id, { status: "done", fields, personId, simulated, card: out.card });
  return "done";
}

// The Simulated card photos live with the Simulators; re-exported for tests and callers that name them here.
export { SIMULATED_CARDS, simulatedCardRegions } from "../../platform/simulators/cards.ts";
