// View-model for the card review screen (task 21.1, AC-R4.4, AC-R4.5, AC-R34.13). Pure: no I/O, no React.
// The image shows on the left and the fields on the right; the field in focus decides which image region is highlighted.
// Used by /captures/[id] (app/captures/[id]/page.tsx and components/card-review-screen.tsx). UNVERIFIED in a browser.
// A Badge QR capture (CR-01 task 50.2, AC-R3.6) has no photo: its card was read from the badge's code, so the review draws the
// card and marks each detail "From the badge QR" instead of a confidence; it is never Simulated.
// CR-02 W1-E5 (CR2-R12.5, CR2-P5): a capture kept because no name could be read (fields.review "no_name") is reviewed by typing
// the name: an adult's form also offers the phone and email that were read; a minor's form takes the name only and shows only
// the photo. "Remove this card" keeps nothing. Either way the photo is deleted (src/modules/capture/pg-store.ts).
// CR-02 W3-E11 (CR2-R43.1): a two-sided card's photo holds the front above the back; the review says so, names the details
// read from the back and lists a back value the front's won over (src/modules/cards/sides.ts). A name in Devanagari or Tamil is
// shown as written with its Latin form next to it, and the confirmed card keeps both (fields.nameLatin).
import type { CardField, CardOutcome, ExtractedCard, RegionBox } from "../modules/cards/index.ts";
import { latinName } from "../modules/cards/script.ts";
import type { CaptureSource } from "../modules/capture/index.ts";
import { reviewStateOf, type ReviewedDetails } from "../modules/capture/review-state.ts";
import { normaliseEmail, normalisePhone } from "../modules/identity/index.ts";

/** A field below this confidence is marked for a closer look. */
export const LOW_CONFIDENCE = 0.7;

export interface CardFieldRowView {
  /** Stable id for focus, for example `phone:0`. */
  id: string;
  label: string;
  value: string;
  confidencePercent: number;
  needsCheck: boolean;
  focused: boolean;
  regionId: string;
}

export interface CardHighlightView {
  regionId: string;
  box: RegionBox;
}

export interface CardOtherTextView {
  id: string;
  text: string;
  focused: boolean;
  regionId: string;
}

export interface CardReviewView {
  cardId: string;
  /** Left side. The highlight is null when no field has focus. */
  image: { src: string; alt: string; highlight: CardHighlightView | null };
  /** Right side, in reading order. */
  rows: CardFieldRowView[];
  otherText: CardOtherTextView[];
}

export interface CardProblemView {
  cardId: string;
  sentence: string;
}

export interface CardBatchReviewView {
  sentence: string;
  cards: CardReviewView[];
  problems: CardProblemView[];
}

const LABELS = { name: "Name", title: "Job title", organisation: "Organisation", phone: "Phone number", email: "Email address", website: "Website", address: "Address" } as const;

interface Entry {
  id: string;
  label: string;
  field: CardField;
}

function entries(card: ExtractedCard): Entry[] {
  const out: Entry[] = [];
  const one = (key: "name" | "title" | "organisation" | "website" | "address") => {
    const f = card[key];
    if (f) out.push({ id: `${key}:0`, label: LABELS[key], field: f });
  };
  const many = (key: "phone" | "email", list: CardField[]) => list.forEach((f, i) => out.push({ id: `${key}:${i}`, label: LABELS[key], field: f }));
  one("name");
  one("title");
  one("organisation");
  many("phone", card.phones);
  many("email", card.emails);
  one("website");
  one("address");
  return out;
}

/** Builds the review of one card. `focusId` is a row id (`phone:0`) or an other-text id (`other:1`); an unknown id focuses nothing. */
export function buildCardReview(card: ExtractedCard, imageSrc: string, focusId: string | null = null): CardReviewView {
  const rows = entries(card).map((e): CardFieldRowView => ({
    id: e.id,
    label: e.label,
    value: e.field.value,
    confidencePercent: Math.round(e.field.confidence * 100),
    needsCheck: e.field.confidence < LOW_CONFIDENCE,
    focused: e.id === focusId,
    regionId: e.field.regionId,
  }));
  const otherText = card.other.map((o, i): CardOtherTextView => ({ id: `other:${i}`, text: o.text, focused: `other:${i}` === focusId, regionId: o.regionId }));
  let highlight: CardHighlightView | null = null;
  const hit = entries(card).find((e) => e.id === focusId);
  if (hit) highlight = { regionId: hit.field.regionId, box: hit.field.box };
  else {
    const i = card.other.findIndex((_, k) => `other:${k}` === focusId);
    if (i >= 0) highlight = { regionId: card.other[i]!.regionId, box: card.other[i]!.box };
  }
  return { cardId: card.cardId, image: { src: imageSrc, alt: "The business card photo", highlight }, rows, otherText };
}

const PROBLEMS: Record<Exclude<CardOutcome["status"], "extracted">, string> = {
  unreadable: "We could not read this card. Try a clearer photo, or type the details in.",
  not_a_card: "This photo does not look like a business card.",
  failed: "We could not process this card just now. The other cards were not affected.",
};

/** Builds the review of a batch. Unreadable, non-card and failed cards are listed as problems; the rest are reviewable. */
export function buildBatchReview(outcomes: CardOutcome[], imageSrc: (cardId: string) => string): CardBatchReviewView {
  const cards: CardReviewView[] = [];
  const problems: CardProblemView[] = [];
  for (const o of outcomes) {
    if (o.status === "extracted") cards.push(buildCardReview(o.card, imageSrc(o.cardId)));
    else problems.push({ cardId: o.cardId, sentence: PROBLEMS[o.status] });
  }
  const sentence =
    outcomes.length === 0
      ? "No cards to review."
      : problems.length === 0
        ? `${cards.length} ${cards.length === 1 ? "card" : "cards"} ready to review.`
        : `${cards.length} of ${outcomes.length} ${outcomes.length === 1 ? "card" : "cards"} ready to review. ${problems.length} could not be read.`;
  return { sentence, cards, problems };
}

// ---- The /captures/[id] page and its Confirm action ----

/** A region box as SVG numbers on a 0..1000 viewBox, clamped so a bad box never draws outside the photo. */
export function regionRect(box: RegionBox): { x: number; y: number; width: number; height: number } {
  const c = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
  const x = c(box.x);
  const y = c(box.y);
  return { x: Math.round(x * 1000), y: Math.round(y * 1000), width: Math.round(Math.min(c(box.width), 1 - x) * 1000), height: Math.round(Math.min(c(box.height), 1 - y) * 1000) };
}

export interface CaptureReviewInput {
  id: string;
  eventId: string;
  eventName: string;
  status: string;
  fields: Record<string, unknown>;
  card: ExtractedCard | null;
  hasImage: boolean;
  simulated: boolean;
  reviewedAt: string | null;
  /** Absent reads as a card photo. */
  source?: CaptureSource;
}

export type CaptureReviewPage =
  | { state: "error"; sentence: string; backHref: string | null }
  | { state: "waiting" | "problem"; sentence: string; backHref: string }
  | { state: "confirmed"; sentence: string; backHref: string; lines: { label: string; value: string }[] }
  /**
   * imageSrc is null once the photo is gone (the seven-day purge, CR1-R34.4): the X-ray then draws the card from the reading.
   * `sides` 2: the photo holds the front above the back; `fromBack` names the details read from the back and `setAside` the
   * back values a front value won over (CR2-R43.1). `nameLatin` is the Latin form of a name in Devanagari or Tamil.
   */
  | {
      state: "ready";
      sentence: string;
      backHref: string;
      card: ExtractedCard;
      imageSrc: string | null;
      simulated: boolean;
      source: CaptureSource;
      sides: 1 | 2;
      nameLatin: string | null;
      fromBack: string[];
      setAside: { label: string; value: string }[];
    }
  /**
   * CR2-R12.5: no name could be read. The member types it (a minor: the name only, no contact field) or removes the card.
   * `read` holds the adult's details that were read, to prefill the form; always null for a minor.
   */
  | { state: "name"; sentence: string; backHref: string; imageSrc: string | null; minor: boolean; read: { phone: string; email: string; organisation: string } | null; action: string; sides: 1 | 2 };

const STATUS_SENTENCES: Record<string, string> = {
  synced: "This card is still being read. Check back in a minute.",
  unreadable: PROBLEMS.unreadable,
  not_a_card: PROBLEMS.not_a_card,
  failed: PROBLEMS.failed,
};

const SAVED_LABELS: [string, string][] = [
  ["name", "Name"],
  ["nameLatin", "Name in Latin letters"],
  ["title", "Job title"],
  ["organisation", "Organisation"],
  ["phone", "Phone number"],
  ["email", "Email address"],
  ["website", "Website"],
  ["address", "Address"],
];

/** The words under a two-sided card's photo (CR2-R43.1). */
export const TWO_SIDED_WORDS = {
  photo: "Both sides of this card: the front is above, the back below.",
  fromBack: "Read from the back:",
  setAside: "Also on the back. The front's value is used; type this one in above if it is the right one.",
  nameLatin: "Name in Latin letters:",
  nameLatinNote: "The name is kept as written on the card. Search finds it by either spelling.",
} as const;

/** Labels of the details a two-sided card took from its back, in reading order, each once. */
function fromBackLabels(card: ExtractedCard): string[] {
  const out: string[] = [];
  for (const e of entries(card)) if (e.field.side === "back" && !out.includes(e.label)) out.push(e.label);
  return out;
}

/** The ready view of a read card: the photo (or the drawn card), its sides and the name's Latin form. */
function readyView(c: CaptureReviewInput, card: ExtractedCard, base: { sentence: string; backHref: string; imageSrc: string | null; simulated: boolean; source: CaptureSource }): CaptureReviewPage {
  const sides = card.sides === 2 || c.fields.sides === 2 ? 2 : 1;
  return {
    state: "ready",
    ...base,
    card,
    sides,
    nameLatin: card.nameLatin ?? latinName(card.name?.value),
    fromBack: sides === 2 ? fromBackLabels(card) : [],
    setAside: (card.setAside ?? []).map((a) => ({ label: LABELS[a.name], value: a.value.slice(0, MAX_FIELD_CHARS) })),
  };
}

export function captureReviewPage(load: { ok: true; capture: CaptureReviewInput } | { ok: false }): CaptureReviewPage {
  if (!load.ok) return { state: "error", sentence: "This card could not be loaded right now. Nothing was changed.", backHref: null };
  const c = load.capture;
  const backHref = `/events/${encodeURIComponent(c.eventId)}`;
  const review = reviewStateOf(c.fields);
  const minor = c.fields.minor === true;
  if (review === "no_name" && c.reviewedAt === null) {
    const text = (k: string) => (typeof c.fields[k] === "string" ? String(c.fields[k]).slice(0, MAX_FIELD_CHARS) : "");
    const imageSrc = c.hasImage ? `/api/captures/${encodeURIComponent(c.id)}/image` : null;
    return {
      state: "name",
      sentence: minor
        ? `${NAMELESS_SENTENCES.minor}${imageSrc ? "" : ` ${NAMELESS_SENTENCES.purged}`}`
        : `${NAMELESS_SENTENCES.adult}${imageSrc ? "" : ` ${NAMELESS_SENTENCES.purged}`}`,
      backHref,
      imageSrc,
      minor,
      read: minor ? null : { phone: text("phone"), email: text("email"), organisation: text("organisation") },
      action: `/api/captures/${encodeURIComponent(c.id)}/review`,
      sides: c.fields.sides === 2 ? 2 : 1,
    };
  }
  if (review === "naming") return { state: "waiting", sentence: NAMELESS_SENTENCES.naming, backHref };
  if (review === "discarded") return { state: "confirmed", sentence: NAMELESS_SENTENCES.removed, backHref, lines: [] };
  if (c.reviewedAt !== null) {
    const lines = SAVED_LABELS.map(([k, label]) => ({ label, value: typeof c.fields[k] === "string" ? String(c.fields[k]).slice(0, 300) : "" })).filter((l) => l.value.trim() !== "");
    return { state: "confirmed", sentence: c.source === "badge_qr" ? "This card is confirmed. Its details came from the badge QR, so no photo was kept." : "This card is confirmed. Its photo has been deleted.", backHref, lines };
  }
  // Badge QR: the details came from the code, so there is no photo to check against and nothing was guessed (AC-R3.6).
  if (c.source === "badge_qr" && c.status === "done" && c.card) {
    return readyView(c, c.card, {
      sentence: "These details were read from the badge QR code, not from a photo, so no AI read them. Check each one, then confirm.",
      backHref,
      imageSrc: null,
      simulated: false,
      source: "badge_qr",
    });
  }
  if (c.status === "done" && c.card && c.hasImage) {
    return readyView(c, c.card, {
      sentence: "Check each detail against the photo, correct it if needed, then confirm. The photo is deleted when you confirm.",
      backHref,
      imageSrc: `/api/captures/${encodeURIComponent(c.id)}/image`,
      simulated: c.simulated,
      source: "card_photo",
    });
  }
  // The reading and its regions outlive the photo (CR1-R34.1, CR1-R34.4), so the card can still be checked and confirmed.
  if (c.status === "done" && c.card) {
    return readyView(c, c.card, {
      sentence: "The photo was deleted after 7 days. Check each detail against the card drawn from what was read, then confirm.",
      backHref,
      imageSrc: null,
      simulated: c.simulated,
      source: "card_photo",
    });
  }
  if (c.status === "done") return { state: "problem", sentence: "This card was read before photos were kept for review, so there is no photo to check against.", backHref };
  return { state: c.status === "synced" ? "waiting" : "problem", sentence: STATUS_SENTENCES[c.status] ?? PROBLEMS.failed, backHref };
}

/** The words of a capture kept for review because no name could be read (CR2-R12.5). */
export const NAMELESS_SENTENCES = {
  adult: "No name could be read from this card, so no person was added yet. Type the name as it is on the photo, check the phone or email, then save. The photo is deleted when you save.",
  minor: "No name could be read from this card of a visitor under 18. Type the name only: no contact details are kept for an under-18 visitor. The photo is deleted when you save.",
  purged: "The photo was deleted after 7 days, so type the name only if you know it.",
  naming: "The name was saved and the photo deleted. The person is being added; check back in a minute.",
  removed: "This card was removed on review. Nothing was kept, and its photo was deleted.",
} as const;

export const CARD_REVIEW_ERRORS = {
  badForm: "Something was missing from the form. Nothing was changed.",
  tooLong: "Keep each detail under 300 characters.",
  gone: "This card is not ready for review. Nothing was changed.",
  reviewed: "This card was already confirmed.",
  name: "Type the name as it is on the card, up to 300 characters.",
  contact: "Add a phone number with its country code or an email address, so the person can be reached.",
  phone: "This phone number could not be read. Use the country code, for example +91 99999 01234.",
  email: "This email address could not be read. Check it and try again.",
  unavailable: "This could not be done right now. Nothing was changed. Try again later.",
} as const;
export type CardReviewErrorCode = keyof typeof CARD_REVIEW_ERRORS;
/** The page shows only text from the fixed table, never text taken from the URL. */
export const cardReviewErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(CARD_REVIEW_ERRORS, code) ? CARD_REVIEW_ERRORS[code as CardReviewErrorCode] : null;

export const MAX_FIELD_CHARS = 300;

export interface CardCorrections {
  /** Saved over captures.fields: the flat shape the capture list reads, plus every phone and email. */
  fields: {
    name: string | null;
    /** The Latin form of a name in Devanagari or Tamil (CR2-R43.1): the card's own when the name was kept, else made again. */
    nameLatin: string | null;
    title: string | null;
    organisation: string | null;
    phone: string | null;
    email: string | null;
    website: string | null;
    address: string | null;
    phones: string[];
    emails: string[];
  };
  /** Row ids whose value the member changed or cleared, for the audit row (names only, never values). */
  changed: string[];
}

/**
 * Reads the posted form of the review screen. Each input is named by its row id (`phone:0`); a missing input keeps the read
 * value, an empty one clears it. Emails are lowercased, as the capture job does.
 */
export function parseCardCorrections(card: ExtractedCard, form: (name: string) => string | undefined): { ok: true; value: CardCorrections } | { ok: false; code: CardReviewErrorCode } {
  const changed: string[] = [];
  const values = new Map<string, string | null>();
  for (const e of entries(card)) {
    const raw = form(e.id);
    const v = raw === undefined ? e.field.value : raw.replace(/\s+/g, " ").trim();
    if (v.length > MAX_FIELD_CHARS) return { ok: false, code: "tooLong" };
    const kept = v === "" ? null : e.id.startsWith("email:") ? v.toLowerCase() : v;
    if (kept !== (e.id.startsWith("email:") ? e.field.value.toLowerCase() : e.field.value)) changed.push(e.id);
    values.set(e.id, kept);
  }
  const one = (k: string) => values.get(`${k}:0`) ?? null;
  const list = (k: "phone" | "email") => [...values.entries()].filter(([id, v]) => id.startsWith(`${k}:`) && v !== null).map(([, v]) => v as string);
  const phones = list("phone");
  const emails = list("email");
  return {
    ok: true,
    value: {
      fields: { name: one("name"), nameLatin: nameLatinFor(card, one("name")), title: one("title"), organisation: one("organisation"), phone: phones[0] ?? null, email: emails[0] ?? null, website: one("website"), address: one("address"), phones, emails },
      changed,
    },
  };
}

/** The Latin form kept with a confirmed name: the card's own while the name is the one read, else made from the typed name. */
function nameLatinFor(card: ExtractedCard, name: string | null): string | null {
  if (name === null) return null;
  if (card.name && name === card.name.value && card.nameLatin) return card.nameLatin;
  return latinName(name);
}

export type NamelessReviewInput = { action: "name"; details: ReviewedDetails } | { action: "remove" };

/**
 * Reads the posted review of a capture with no readable name (CR2-R12.5). `action` is "remove" or "name". For an adult the
 * name and a phone or an email are needed (a person is reached by one of them); for a minor only the name is read, and any
 * phone or email in the form is ignored (CR2-P5). The phone and email are checked by the Identity_Resolver's own rules.
 */
export function parseNamelessReview(minor: boolean, form: (name: string) => string | undefined): { ok: true; value: NamelessReviewInput } | { ok: false; code: CardReviewErrorCode } {
  const action = form("action");
  if (action === "remove") return { ok: true, value: { action: "remove" } };
  if (action !== "name") return { ok: false, code: "badForm" };
  const clean = (k: string) => (form(k) ?? "").replace(/\s+/g, " ").trim();
  const name = clean("name");
  if (name === "" || name.length > MAX_FIELD_CHARS) return { ok: false, code: "name" };
  if (minor) return { ok: true, value: { action: "name", details: { name, phone: null, email: null } } };
  const phoneRaw = clean("phone");
  const emailRaw = clean("email");
  if (phoneRaw.length > MAX_FIELD_CHARS || emailRaw.length > MAX_FIELD_CHARS) return { ok: false, code: "tooLong" };
  const phone = phoneRaw === "" ? null : normalisePhone(phoneRaw);
  const email = emailRaw === "" ? null : normaliseEmail(emailRaw);
  if (phoneRaw !== "" && !phone) return { ok: false, code: "phone" };
  if (emailRaw !== "" && !email) return { ok: false, code: "email" };
  if (!phone && !email) return { ok: false, code: "contact" };
  return { ok: true, value: { action: "name", details: { name, phone: phone ? phoneRaw : null, email } } };
}
