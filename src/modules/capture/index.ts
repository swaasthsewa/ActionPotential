// Expo_Mode capture sync and after-sync processing (tasks 21.2 to 21.4; AC-R3.4a, AC-R3.5, AC-R3.8, AC-R36.3, AC-R36.4, AC-R36.5).
// The browser keeps each Capture in IndexedDB with a client-generated id and sends it when online. The sync upserts on
// (workspace_id, client_capture_id), so a capture sent twice, or by two tabs at once, is stored once (AC-P7). After a new
// capture is stored, the capture_process Worker job reads the card, finds or creates the Person and records the basis:
// card_given for "they gave me their card for a follow-up", staff_verbal with the staff member and time for "they agreed
// verbally to updates", and nothing for "not asked" (AC-R36.5). The photo is dropped once read (AC-R29.5a).
import { createHash } from "node:crypto";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import { sniff } from "../upload/index.ts";
import { extractCard, type CardRegion, type ExtractedCard } from "../cards/index.ts";
import type { Channel } from "../consent/types.ts";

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
  image: Uint8Array | null;
}

export interface NewCapture {
  clientCaptureId: string;
  eventId: string;
  tag: Tag;
  agreement: Agreement;
  note: string | null;
  capturedAt: string;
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
  return { ok: true, capture: { clientCaptureId: i.clientCaptureId, eventId: i.eventId, tag: i.tag as Tag, agreement: i.agreement as Agreement, note, capturedAt, image: i.image, imageType: kind } };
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
}

export interface CardFields {
  name: string | null;
  title: string | null;
  organisation: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
}

export interface ProcessDeps {
  gateway: Pick<Gateway, "run">;
  load(ws: string, id: string): Promise<StoredCapture | null>;
  /** Reads the card's regions. In Sandbox_Mode a Simulated reader stands in (simulatedCardRegions). Null: no reader is set up. */
  readRegions(image: Uint8Array): Promise<CardRegion[] | null>;
  simulated: boolean;
  ensurePerson(ws: string, p: { name: string; organisation: string | null; email: string | null; phone: string | null }): Promise<string>;
  recordBasis(ws: string, b: { personId: string; agreement: Exclude<Agreement, "not_asked">; channel: Channel; capturedBy: string; noticeVersion: string; personal: Record<string, string> }, ctx: WorkspaceContext): Promise<void>;
  finish(ws: string, id: string, r: { status: "done" | "unreadable" | "not_a_card" | "failed"; fields: Record<string, unknown>; personId: string | null; simulated: boolean }): Promise<void>;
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
  const regions = await deps.readRegions(c.image);
  if (regions === null) {
    await deps.finish(ws, id, { status: "failed", fields: { reason: "Card reading is not set up on this site yet." }, personId: null, simulated: false });
    return "failed";
  }
  const out = await extractCard(deps.gateway as Gateway, { cardId: id, regions }, ctx);
  if (out.status !== "extracted") {
    const status = out.status === "failed" ? "failed" : out.status;
    await deps.finish(ws, id, { status, fields: out.status === "failed" ? { reason: `The card could not be read (${out.code}).` } : {}, personId: null, simulated: deps.simulated });
    return status;
  }
  const f = cardFields(out.card);
  let personId: string | null = null;
  if (f.name && (f.email || f.phone)) {
    personId = await deps.ensurePerson(ws, { name: f.name, organisation: f.organisation, email: f.email, phone: f.phone });
    if (c.agreement !== "not_asked" && c.capturedBy) {
      const channel: Channel = f.email ? "email" : "whatsapp";
      const personal: Record<string, string> = { name: f.name };
      if (f.email) personal.email = f.email;
      if (f.phone) personal.phone = f.phone;
      await deps.recordBasis(ws, { personId, agreement: c.agreement, channel, capturedBy: c.capturedBy, noticeVersion: c.noticeVersion, personal }, ctx);
    }
  }
  await deps.finish(ws, id, { status: "done", fields: { ...f }, personId, simulated: deps.simulated });
  return "done";
}

// ---------- the Simulated card reader (Sandbox_Mode only; docs/decisions.md) ----------

/** Synthetic cards: reserved .example.com domains and the 99999 0xxxx phone range used by the seed. */
export const SIMULATED_CARDS: string[][] = [
  ["Kavya Reddy", "Head of Purchase", "Reddy International School", "+91 99999 01101", "kavya@reddy-school.example.com", "www.reddy-school.example.com"],
  ["Arjun Nair", "Principal", "Nair Public School", "+91 99999 01102", "arjun.nair@nair-school.example.com"],
  ["Farah Khan", "Store Manager", "Khan Stationers", "+91 99999 01103", "farah@khan-stationers.example.com"],
  ["Vikram Joshi", "Administrator", "Joshi Academy", "+91 99999 01104", "vikram@joshi-academy.example.com"],
  ["Ananya Das", "Coordinator", "Das College of Arts", "+91 99999 01105", "ananya.das@das-college.example.com"],
  ["Suresh Pillai", "Owner", "Pillai Book Depot", "+91 99999 01106"],
];

/** Picks a synthetic card from the photo's hash, so the same photo always reads the same way. Labelled *Simulated* in the UI. */
export function simulatedCardRegions(image: Uint8Array): CardRegion[] {
  const h = createHash("sha256").update(image).digest();
  const card = SIMULATED_CARDS[h[0] % SIMULATED_CARDS.length];
  return card.map((text, i) => ({ id: `r${i + 1}`, text, box: { x: 0.08, y: 0.12 + i * 0.13, width: 0.8, height: 0.1 } }));
}
