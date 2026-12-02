// Expo_Mode capture sync and after-sync processing (tasks 21.2 to 21.4; AC-R3.4a, AC-R3.5, AC-R3.8, AC-R36.3, AC-R36.4, AC-R36.5).
// The browser keeps each Capture in IndexedDB with a client-generated id and sends it when online. The sync upserts on
// (workspace_id, client_capture_id), so a capture sent twice, or by two tabs at once, is stored once (AC-P7). After a new
// capture is stored, the capture_process Worker job reads the card, finds or creates the Person and records the basis:
// card_given for "they gave me their card for a follow-up", staff_verbal with the staff member and time for "they agreed
// verbally to updates", and nothing for "not asked" (AC-R36.5). A card that was read keeps its photo until a member confirms
// it on the card review screen (task 21.1); any other outcome drops the photo once read (AC-R29.5a).
// At a college fair (CR-01 task 44.1; AC-R2.3, AC-R38.6, AC-R38.8) every capture carries the answer to "Are you 18 or older?".
// A no applies the Visitor_Form's rule: only the name is kept (no contact, organisation, note, photo or basis), the person is
// marked as under 18, and when staff typed the guardian's phone or email the Guardian_Request is made for them.
// Capture modes (CR-01 tasks 50.2 and 50.3; original tasks 47 and 48; AC-R3.3c, AC-R3.6, AC-R38.8): a Badge QR capture carries
// the text of the visitor's badge QR instead of a photo. The sync parses it again (src/modules/cards/badge-qr.ts) and, for a
// vCard or MECARD, stores the contact with no photo; the capture job then takes the card's fields from it, with no AI call. A
// capture may also carry a voice note recording (up to 5 MB), which the capture_voice job turns into the note and then deletes
// (src/modules/capture/voice.ts). A minor's capture keeps no voice note.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import { sniff } from "../upload/index.ts";
import { extractCard, type ExtractedCard } from "../cards/index.ts";
import type { CardReading } from "../cards/reader.ts";
import type { Channel } from "../consent/types.ts";
import { normaliseEmail, normalisePhone } from "../identity/index.ts";
import { validTiming } from "../../views/capture-timing.ts";
import { parseGuardianContact, type GuardianContact } from "../guardian/index.ts";
import { badgeCard, MAX_BADGE_TEXT, parseBadgeQr, type BadgeContact } from "../cards/badge-qr.ts";
import { MAX_AUDIO_BYTES, sniffAudio, type AudioType } from "./voice-note.ts";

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
/** How a capture's details were taken (captures.source, migration 0033). */
export const CAPTURE_SOURCES = ["card_photo", "badge_qr"] as const;
export type CaptureSource = (typeof CAPTURE_SOURCES)[number];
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
  /** College fair only: "yes" (18 or older) or "no" (under 18); empty elsewhere (AC-R38.6). */
  adult?: unknown;
  /** College fair, under 18 only: the guardian's phone or email, if staff typed it. */
  guardianContact?: unknown;
  /** Badge QR mode: the text of the badge's QR code, when the phone found a vCard or MECARD in it. The photo is then not sent. */
  badgeText?: unknown;
  /** A voice note recording, if one was made (up to MAX_AUDIO_BYTES). */
  audio?: Uint8Array | null;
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
  /** Null for a badge capture: its details come from the code, so no photo is kept. */
  image: Uint8Array | null;
  imageType: "jpeg" | "png" | null;
  source: CaptureSource;
  /** The badge's contact, parsed on the server; set only for a badge capture. */
  badge: BadgeContact | null;
  /** The voice note recording and its container, or null; always null for a minor (AC-R38.8). */
  audio: Uint8Array | null;
  audioType: AudioType | null;
  /** The age answer: true (18 or older), false (under 18), or null when it was not asked (not a college fair). */
  adult: boolean | null;
  /** The guardian's contact, normalised (E.164 or lowercase email); only for a minor. */
  guardianContact: string | null;
}

export type SyncRefusal = {
  ok: false;
  code: "invalid" | "image_missing" | "image_too_large" | "heic" | "not_image" | "unknown_event" | "age" | "guardian" | "badge" | "audio_too_large" | "not_audio";
  message: string;
};

export const SYNC_MESSAGES: Record<SyncRefusal["code"], string> = {
  invalid: "This capture is missing its tag or its answer. Open it in the list and save it again.",
  image_missing: "This capture has no photo. Take the photo again.",
  image_too_large: "This photo is over 10 MB. Take it again at a lower resolution.",
  heic: "This photo is in HEIC format, which cannot be read here. Set the camera to JPEG (Most Compatible) and take it again.",
  not_image: "This file is not a JPEG or PNG photo.",
  unknown_event: "This event was not found in your workspace.",
  age: 'At a college fair every capture needs the answer to "Are you 18 or older?". Capture the card again and answer it.',
  guardian: "The guardian's contact is not a phone number with the country code or an email address. Capture the card again and correct it.",
  badge: "This badge QR holds no contact card. Take a photo of the badge or the business card instead.",
  audio_too_large: "This voice note is over 5 MB. Record a shorter one.",
  not_audio: "This voice note is not a recording this site can read. Record it again.",
};

/** Checks one synced capture. Content is sniffed; the declared type is ignored (AC-R29.3). */
export function validateSync(i: SyncInput, nowIso: string): { ok: true; capture: NewCapture } | SyncRefusal {
  const bad = (code: SyncRefusal["code"]): SyncRefusal => ({ ok: false, code, message: SYNC_MESSAGES[code] });
  if (typeof i.clientCaptureId !== "string" || !CLIENT_ID.test(i.clientCaptureId)) return bad("invalid");
  if (typeof i.eventId !== "string" || !UUID.test(i.eventId)) return bad("unknown_event");
  if (!TAGS.includes(i.tag as Tag) || !AGREEMENTS.includes(i.agreement as Agreement)) return bad("invalid");
  // Badge QR (AC-R3.6): the server parses the code's text itself; only a contact card replaces the photo.
  let badge: BadgeContact | null = null;
  if (typeof i.badgeText === "string" && i.badgeText.trim() !== "") {
    if (i.badgeText.length > MAX_BADGE_TEXT) return bad("badge");
    const reading = parseBadgeQr(i.badgeText);
    if (reading.kind !== "contact") return bad("badge");
    badge = reading.contact;
  }
  let image: Uint8Array | null = null;
  let imageType: "jpeg" | "png" | null = null;
  if (!badge) {
    if (!i.image || i.image.length === 0) return bad("image_missing");
    if (i.image.length > MAX_IMAGE_BYTES) return bad("image_too_large");
    const kind = sniff(i.image);
    if (kind === "heic") return bad("heic");
    if (kind !== "jpeg" && kind !== "png") return bad("not_image");
    image = i.image;
    imageType = kind;
  }
  const at = typeof i.capturedAt === "string" ? new Date(i.capturedAt) : new Date(Number.NaN);
  // A phone clock may be off; a time that does not parse or lies in the future is replaced by the server's time.
  const capturedAt = Number.isNaN(at.getTime()) || at.toISOString() > nowIso ? nowIso : at.toISOString();
  const adult = i.adult === "yes" ? true : i.adult === "no" ? false : i.adult === undefined || i.adult === null || i.adult === "" ? null : undefined;
  if (adult === undefined) return bad("invalid");
  const rawContact = typeof i.guardianContact === "string" ? i.guardianContact.trim() : "";
  let guardian: GuardianContact | null = null;
  if (rawContact !== "") {
    if (adult !== false) return bad("invalid");
    guardian = parseGuardianContact(rawContact);
    if (!guardian) return bad("guardian");
  }
  // A minor gets no basis, no note and no voice note: only what the Guardian_Request needs is kept (AC-R38.2, AC-R38.6, AC-R38.8).
  const minor = adult === false;
  const note = !minor && typeof i.note === "string" && i.note.trim() !== "" ? i.note.trim().slice(0, 1000) : null;
  let audio: Uint8Array | null = null;
  let audioType: AudioType | null = null;
  if (!minor && i.audio && i.audio.length > 0) {
    if (i.audio.length > MAX_AUDIO_BYTES) return bad("audio_too_large");
    audioType = sniffAudio(i.audio);
    if (!audioType) return bad("not_audio");
    audio = i.audio;
  }
  // The timing never refuses a capture: an implausible pair is dropped and the card is still stored (CR1-R43.2).
  const timing = validTiming(i.startedAt, i.savedAt);
  return {
    ok: true,
    capture: {
      clientCaptureId: i.clientCaptureId,
      eventId: i.eventId,
      tag: i.tag as Tag,
      agreement: minor ? "not_asked" : (i.agreement as Agreement),
      note,
      capturedAt,
      startedAt: timing?.startedAt ?? null,
      savedAt: timing?.savedAt ?? null,
      image,
      imageType,
      source: badge ? "badge_qr" : "card_photo",
      badge,
      audio,
      audioType,
      adult,
      guardianContact: guardian ? guardian.value : null,
    },
  };
}

export interface CaptureStore {
  /** Inserts once per client id and enqueues capture_process in the same transaction; a repeat returns created: false. */
  /**
   * At a college fair a capture without the age answer is refused (`needsAge`); at any other Event the answer and the guardian
   * contact are dropped, as they are never asked there.
   */
  upsert(ws: string, memberId: string, c: NewCapture): Promise<{ id: string; created: boolean } | { unknownEvent: true } | { needsAge: true }>;
}

export async function syncCapture(store: CaptureStore, ws: string, memberId: string, i: SyncInput, nowIso: string): Promise<{ ok: true; id: string; duplicate: boolean } | SyncRefusal> {
  const v = validateSync(i, nowIso);
  if (!v.ok) return v;
  const r = await store.upsert(ws, memberId, v.capture);
  if ("unknownEvent" in r) return { ok: false, code: "unknown_event", message: SYNC_MESSAGES.unknown_event };
  if ("needsAge" in r) return { ok: false, code: "age", message: SYNC_MESSAGES.age };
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
  /** The Event, for a minor's Guardian_Request. */
  eventId?: string | null;
  /** The age answer at a college fair; null or absent elsewhere. Only `false` takes the minor path. */
  adult?: boolean | null;
  /** The guardian's contact staff typed for a minor, or null. */
  guardianContact?: string | null;
  /** A badge capture's contact (AC-R3.6): the card is taken from it and no photo is read. Absent or null for a photo. */
  badge?: BadgeContact | null;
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
  /**
   * A college fair capture of someone under 18 (AC-R38.6), as one transaction: the person with their name only and minor_flag
   * set, their Guardian_Request when a contact was given, and the capture's outcome (photo, card and contact dropped). Returns
   * the person id. Without it such a capture is never turned into a person.
   */
  recordMinor?(
    ws: string,
    m: { captureId: string; name: string; eventId: string | null; contact: GuardianContact | null; fields: Record<string, unknown>; simulated: boolean },
    by: { actor: string; ctx: WorkspaceContext },
  ): Promise<string>;
}

/** What the capture list says about a minor's capture (fields.guardian). */
export const MINOR_CAPTURE_WORDS = {
  link: "Under 18: only the name was kept. A guardian link was made: copy it from the person page and hand it over.",
  no_contact: "Under 18: only the name was kept. Add the guardian's phone or email on the person page to make a guardian link.",
  no_name: "Under 18: the name could not be read, so nothing was kept.",
} as const;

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

/**
 * Idempotent: a capture already processed (image dropped, status set) is left as it is. A badge capture's card comes from its
 * contact, with no AI call and no Simulator (AC-R3.6); a photo's card is read and extracted.
 */
export async function processCapture(deps: ProcessDeps, ws: string, id: string, ctx: WorkspaceContext): Promise<string> {
  const c = await deps.load(ws, id);
  if (!c || c.status !== "synced") return "skipped";
  if (c.badge) return storeCard(deps, ws, c, badgeCard(id, c.badge), false, ctx);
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
  return storeCard(deps, ws, c, out.card, simulated, ctx);
}

/** The read card becomes a person (or a minor's name only), with the basis and the follow-up, and the outcome is stored. */
async function storeCard(deps: ProcessDeps, ws: string, c: StoredCapture, card: ExtractedCard, simulated: boolean, ctx: WorkspaceContext): Promise<string> {
  const id = c.id;
  const f = cardFields(card);
  if (c.adult === false) return processMinor(deps, ws, c, f.name, simulated, ctx);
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
  await deps.finish(ws, id, { status: "done", fields, personId, simulated, card });
  return "done";
}

/**
 * AC-R38.2, AC-R38.6: a college fair capture of someone under 18. Only the name is kept: no contact, organisation, title,
 * note, basis or follow-up, and the photo is dropped (no card is kept for review). The person is marked as under 18, and the
 * Guardian_Request is made when staff typed the guardian's contact.
 */
async function processMinor(deps: ProcessDeps, ws: string, c: StoredCapture, name: string | null, simulated: boolean, ctx: WorkspaceContext): Promise<string> {
  if (!name || !deps.recordMinor) {
    await deps.finish(ws, c.id, { status: "done", fields: { minor: true, guardian: MINOR_CAPTURE_WORDS.no_name }, personId: null, simulated, card: null });
    return "done";
  }
  const contact = c.guardianContact ? parseGuardianContact(c.guardianContact) : null;
  const fields = { name, minor: true, guardian: contact ? MINOR_CAPTURE_WORDS.link : MINOR_CAPTURE_WORDS.no_contact };
  await deps.recordMinor(ws, { captureId: c.id, name, eventId: c.eventId ?? null, contact, fields, simulated }, { actor: c.capturedBy ?? "system", ctx });
  return "done";
}

// The Simulated card photos live with the Simulators; re-exported for tests and callers that name them here.
export { SIMULATED_CARDS, simulatedCardRegions } from "../../platform/simulators/cards.ts";
