// Public consent pages: the Visitor_Form at /c/e/[eventToken] and the Receipt_Page with withdrawal at /c/r/[receiptToken]
// (tasks 15.2 and 15.3; AC-R12.3, AC-R12.4a, AC-R12.4c, AC-R12.5, AC-R12.5b, AC-R36.1, AC-R36.2, AC-R37.10, AC-R37.11, AC-R30.1,
// AC-R25.4, AC-R41.3). Pure: ports in, view-models out. UNVERIFIED under Next.js and Postgres.
// Tokens are resolved through resolve_public_token (the `resolve` port); everything after that runs under the workspace's RLS.
// Nothing here is shown to anyone but the holder of the token, and the Receipt_Page only reads that person's own receipts.
import { randomUUID } from "node:crypto";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { issueChallenge, verifyPow } from "../platform/security/pow.ts";
import { hashToken, newToken } from "../platform/security/tokens.ts";
import type { TxRunner } from "../platform/tenancy/index.ts";
import type { BasisRecorder } from "../modules/consent/gate/basis.ts";
import type { ConsentStore } from "../modules/consent/ledger/index.ts";
import type { Channel, ConsentEvent, ConsentPurpose, Method, SignedReceipt } from "../modules/consent/types.ts";
import { normaliseEmail, normalisePhone } from "../modules/identity/index.ts";
import { formatWhen, type WithdrawalService } from "../modules/drafts/index.ts";
import type { EventRow } from "./events.ts";

export type TokenKind = "visitor_form" | "receipt";

export interface PublicResolver {
  /** Wraps resolve_public_token(hash, kind): the workspace id and target id, or null for an unknown or expired token. */
  resolve(kind: TokenKind, tokenHash: Buffer): Promise<{ workspaceId: string; targetId: string } | null>;
}

export interface BusinessInfo {
  name: string;
  grievanceContact: string | null;
  signingKeyId: string;
  ctx: WorkspaceContext;
}

export const PURPOSE_WORDS: Record<ConsentPurpose, string> = {
  follow_up: "Follow up with you about the conversation you had with us",
  event_updates: "Send you updates about this event",
  marketing_email: "Send you news and offers by email",
  marketing_whatsapp: "Send you news and offers on WhatsApp",
  admissions_updates: "Send you updates about admissions",
};
export const CHANNEL_WORDS: Record<Channel, string> = { email: "email", whatsapp: "WhatsApp" };
export const METHOD_WORDS: Record<Method, string> = {
  self_qr: "You ticked the box yourself on the sign-up form",
  card_given: "You gave us your card",
  staff_verbal: "You told a member of our staff",
  import_existing_conversation: "It came from a conversation you already had with us",
};

export const GENERIC_REJECTION = "The form could not be sent. Check your details and try again.";
export const INVALID_LINK = "This link is not valid. Ask the person who gave it to you for a new one.";
export const FIELD_MAX = 200;

/* ---------------------------------------------------------------- Visitor_Form */

export interface Offer {
  /** Form field name and value. */
  id: string;
  purpose: ConsentPurpose;
  label: string;
  /** Fixed channel, or null when the channel follows the contact details the visitor gives. */
  channel: Channel | null;
}

/** Each box starts unticked (AC-R36.2). admissions_updates is offered for school or college events only. */
export function offersFor(kind: EventRow["kind"]): Offer[] {
  const offers: Offer[] = [
    { id: "follow_up", purpose: "follow_up", label: "Follow up with me about what we talked about", channel: null },
    { id: "event_updates", purpose: "event_updates", label: "Send me updates about this event", channel: null },
    { id: "marketing_email", purpose: "marketing_email", label: "Send me news and offers by email", channel: "email" },
    { id: "marketing_whatsapp", purpose: "marketing_whatsapp", label: "Send me news and offers on WhatsApp", channel: "whatsapp" },
  ];
  if (kind === "institutional") offers.push({ id: "admissions_updates", purpose: "admissions_updates", label: "Send me updates about admissions", channel: null });
  return offers;
}

export interface EventContext {
  event: EventRow;
  business: BusinessInfo;
}

/**
 * Where a PersonWriter call comes from, for its audit rows (CR1-R3.2). A Visitor_Form submit is made by the visitor, so the row
 * names `person:<id>`; a card capture names the member who captured it, or "system".
 */
export type PersonWriteBy = { via: "visitor_form"; ctx: WorkspaceContext } | { via: "card_capture"; actor: string; ctx: WorkspaceContext };

export interface PersonWriter {
  /**
   * Finds the person by phone or email, or creates one, and links the organisation (CR1-R7.1). Runs inside the submit
   * transaction, and writes one masked audit row there for an insert or a status change.
   */
  ensure(workspaceId: string, p: { name: string; organisation: string | null; phone: string | null; email: string | null }, by: PersonWriteBy): Promise<string>;
}

export interface VisitorDeps {
  resolver: PublicResolver;
  loadEvent(workspaceId: string, eventId: string): Promise<EventContext | null>;
  people: PersonWriter;
  recorderFor(signingKeyId: string): Pick<BasisRecorder, "recordSelfQr">;
  /** Stores the receipt token's hash (kind `receipt`, target = the first receipt id). */
  issueReceiptToken(workspaceId: string, receiptId: string, tokenHash: Buffer): Promise<void>;
  tx: TxRunner;
  powSecret: string;
  nowMs: () => number;
}

export interface VisitorFormView {
  state: "ready" | "invalid";
  message: string;
  businessName: string;
  eventName: string;
  noticeText: string;
  grievanceContact: string | null;
  offers: Offer[];
  /** Signed challenge for the proof of work. */
  challenge: string;
  legal: string;
}

const INVALID_FORM: VisitorFormView = {
  state: "invalid",
  message: INVALID_LINK,
  businessName: "",
  eventName: "",
  noticeText: "",
  grievanceContact: null,
  offers: [],
  challenge: "",
  legal: "Not legal advice.",
};

async function eventFor(deps: Pick<VisitorDeps, "resolver" | "loadEvent">, token: string): Promise<{ workspaceId: string; ec: EventContext } | null> {
  if (typeof token !== "string" || token.length < 16 || token.length > 64) return null;
  const hit = await deps.resolver.resolve("visitor_form", hashToken(token));
  if (!hit) return null;
  const ec = await deps.loadEvent(hit.workspaceId, hit.targetId);
  return ec ? { workspaceId: hit.workspaceId, ec } : null;
}

export async function visitorFormView(deps: VisitorDeps, token: string): Promise<VisitorFormView> {
  const found = await eventFor(deps, token);
  if (!found) return INVALID_FORM;
  const { event, business } = found.ec;
  return {
    state: "ready",
    message: "Tell us who you are and tick only what you are happy with. Nothing is ticked for you.",
    businessName: business.name,
    eventName: event.name,
    noticeText: event.noticeText,
    grievanceContact: business.grievanceContact,
    offers: offersFor(event.kind),
    challenge: issueChallenge(deps.powSecret, deps.nowMs()),
    legal: "Not legal advice.",
  };
}

export interface VisitorInput {
  name?: string;
  phone?: string;
  email?: string;
  organisation?: string;
  /** Honeypot: a person leaves it empty. */
  website?: string;
  powChallenge?: string;
  powNonce?: string;
  /** Offer ids whose boxes were ticked. */
  ticked?: string[];
}

/** Short codes for rejected submits. The redirect carries the code, never the text, so a link cannot show arbitrary words on the page. */
export const FORM_ERRORS: Record<string, string> = {
  invalid: INVALID_LINK,
  rejected: GENERIC_REJECTION,
  pow: "Wait a moment for the form to get ready, then send it again. The form needs JavaScript turned on.",
  name: `Enter your name, up to ${FIELD_MAX} characters.`,
  organisation: `Keep the organisation or college under ${FIELD_MAX} characters.`,
  contact: "Enter a phone number or an email address.",
  phone: "Enter a phone number with the country code, for example +91 98765 43210.",
  email: "Enter a valid email address.",
  needemail: "Add your email address to tick that box.",
  needphone: "Add your phone number to tick that box.",
  tick: "Tick at least one box so that we know what you agreed to.",
  unavailable: "The form could not be sent right now. Try again.",
};

/** The fixed words for a ?error= code, or null when the code is unknown. */
export const formErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(FORM_ERRORS, code) ? FORM_ERRORS[code] : null);

export type VisitorResult = { ok: true; receiptToken: string; receiptCount: number } | { ok: false; error: string; code: string; status: 400 | 404 };

export async function submitVisitor(deps: VisitorDeps, token: string, input: VisitorInput): Promise<VisitorResult> {
  const found = await eventFor(deps, token);
  if (!found) return { ok: false, error: INVALID_LINK, code: "invalid", status: 404 };
  const { workspaceId, ec } = found;
  // A filled honeypot or a missing or wrong proof gets the same words as a bad form, and nothing is stored.
  if ((input.website ?? "") !== "") return { ok: false, error: GENERIC_REJECTION, code: "rejected", status: 400 };
  if (!verifyPow(deps.powSecret, input.powChallenge, input.powNonce, deps.nowMs()).ok) {
    return { ok: false, error: FORM_ERRORS.pow, code: "pow", status: 400 };
  }
  const name = (input.name ?? "").trim();
  const organisation = (input.organisation ?? "").trim();
  const rawPhone = (input.phone ?? "").trim();
  const rawEmail = (input.email ?? "").trim();
  if (name === "" || name.length > FIELD_MAX) return { ok: false, error: FORM_ERRORS.name, code: "name", status: 400 };
  if (organisation.length > FIELD_MAX) return { ok: false, error: FORM_ERRORS.organisation, code: "organisation", status: 400 };
  if (rawPhone === "" && rawEmail === "") return { ok: false, error: FORM_ERRORS.contact, code: "contact", status: 400 };
  const phone = rawPhone === "" ? null : normalisePhone(rawPhone);
  if (rawPhone !== "" && !phone) return { ok: false, error: FORM_ERRORS.phone, code: "phone", status: 400 };
  const email = rawEmail === "" ? null : normaliseEmail(rawEmail);
  if (rawEmail !== "" && !email) return { ok: false, error: FORM_ERRORS.email, code: "email", status: 400 };

  const offers = offersFor(ec.event.kind);
  const ticks: { purpose: ConsentPurpose; channel: Channel }[] = [];
  for (const id of new Set(input.ticked ?? [])) {
    const offer = offers.find((o) => o.id === id);
    if (!offer) return { ok: false, error: GENERIC_REJECTION, code: "rejected", status: 400 };
    // A fixed channel needs that contact; otherwise one receipt per contact the visitor gave.
    const channels: Channel[] = offer.channel ? [offer.channel] : [...(email ? (["email"] as const) : []), ...(phone ? (["whatsapp"] as const) : [])];
    for (const channel of channels) {
      if ((channel === "email" && !email) || (channel === "whatsapp" && !phone)) {
        return { ok: false, error: `Add your ${channel === "email" ? "email address" : "phone number"} to tick "${offer.label}".`, code: channel === "email" ? "needemail" : "needphone", status: 400 };
      }
      ticks.push({ purpose: offer.purpose, channel });
    }
  }
  if (ticks.length === 0) return { ok: false, error: FORM_ERRORS.tick, code: "tick", status: 400 };

  const personal: Record<string, string> = { name };
  if (organisation !== "") personal.organisation = organisation;
  if (phone) personal.phone = phone;
  if (email) personal.email = email;
  const ctx = ec.business.ctx;
  const { token: receiptToken, hash } = newToken();
  // One transaction: a failure leaves no Person, no receipt and no token.
  const receipts = await deps.tx.run(workspaceId, async () => {
    const personId = await deps.people.ensure(workspaceId, { name, organisation: organisation === "" ? null : organisation, phone, email }, { via: "visitor_form", ctx });
    const made = await deps.recorderFor(ec.business.signingKeyId).recordSelfQr(
      { personId, noticeVersion: ec.event.noticeVersion, personal, ticks, evidenceRef: `event:${ec.event.id};form:${randomUUID()}` },
      ctx,
    );
    if (made.length === 0) throw new Error("no receipt was recorded");
    await deps.issueReceiptToken(workspaceId, made[0].id, hash);
    return made;
  });
  return { ok: true, receiptToken, receiptCount: receipts.length };
}

/* ---------------------------------------------------------------- Receipt_Page */

export interface ReceiptDeps {
  resolver: PublicResolver;
  consent: ConsentStore;
  /** One receipt by id, for the token's target. */
  receiptById(workspaceId: string, receiptId: string): Promise<SignedReceipt | null>;
  business(workspaceId: string): Promise<BusinessInfo | null>;
  loadEvent(workspaceId: string, eventId: string): Promise<EventContext | null>;
  withdrawal: WithdrawalService;
}

export interface ReceiptItem {
  purpose: ConsentPurpose;
  words: string;
  channels: string;
  when: string;
  where: string;
  how: string;
  state: "active" | "withdrawn";
  /** Label of this purpose's Withdraw button, or null once it is withdrawn. */
  withdrawLabel: string | null;
}

export interface ReceiptPageView {
  state: "ready" | "invalid";
  message: string;
  businessName: string;
  items: ReceiptItem[];
  retention: string;
  rights: string[];
  grievanceContact: string | null;
  canWithdrawAll: boolean;
  withdrawAllLabel: string;
  legal: string;
}

export const RETENTION_WORDS =
  "We keep your details while you are happy to be contacted, and for 365 days after that. If you withdraw, we delete them 30 days later unless the law requires us to keep them. The record of what you agreed to is kept for 7 years as proof.";
export const RIGHTS_WORDS = [
  "Access: ask what we hold about you.",
  "Correction: ask us to fix anything that is wrong.",
  "Erasure: ask us to delete your details. We handle these requests through the grievance contact below.",
  "Grievance: tell us if you are unhappy about how your details are used.",
];

const INVALID_RECEIPT: ReceiptPageView = {
  state: "invalid",
  message: INVALID_LINK,
  businessName: "",
  items: [],
  retention: "",
  rights: [],
  grievanceContact: null,
  canWithdrawAll: false,
  withdrawAllLabel: "Withdraw everything",
  legal: "Not legal advice.",
};

/** A purpose is withdrawn when a `withdrawn` event for the person's receipts of that purpose follows this receipt's grant. */
export function receiptState(receipt: SignedReceipt, sameWho: SignedReceipt[], events: ConsentEvent[]): "active" | "withdrawn" {
  const grant = events.find((e) => e.receiptId === receipt.id && e.kind === "granted");
  if (!grant) return "withdrawn";
  const ids = new Set(sameWho.filter((r) => r.purpose === receipt.purpose).map((r) => r.id));
  return events.some((e) => e.kind === "withdrawn" && ids.has(e.receiptId) && e.seq > grant.seq) ? "withdrawn" : "active";
}

async function receiptFor(deps: ReceiptDeps, token: string): Promise<{ workspaceId: string; first: SignedReceipt } | null> {
  if (typeof token !== "string" || token.length < 16 || token.length > 64) return null;
  const hit = await deps.resolver.resolve("receipt", hashToken(token));
  if (!hit) return null;
  const first = await deps.receiptById(hit.workspaceId, hit.targetId);
  return first ? { workspaceId: hit.workspaceId, first } : null;
}

const eventIdOf = (evidenceRef: string | null): string | null => /^event:([0-9a-f-]{36})(;|$)/i.exec(evidenceRef ?? "")?.[1] ?? null;

export async function receiptPageView(deps: ReceiptDeps, token: string): Promise<ReceiptPageView> {
  const found = await receiptFor(deps, token);
  if (!found) return INVALID_RECEIPT;
  const { workspaceId, first } = found;
  const business = await deps.business(workspaceId);
  if (!business) return INVALID_RECEIPT;
  // Only this person's receipts from this one form, never anyone else's (AC-R37.10).
  const mine = await deps.consent.receiptsForPerson(workspaceId, first.personId);
  const shown = mine.filter((r) => r.evidenceRef === first.evidenceRef);
  const events = await deps.consent.eventsForReceipts(workspaceId, mine.map((r) => r.id));
  const evId = eventIdOf(first.evidenceRef);
  const ec = evId ? await deps.loadEvent(workspaceId, evId) : null;
  const where = ec ? `${ec.event.name}${ec.event.venue ? `, ${ec.event.venue}` : ""}` : "In person";

  const items: ReceiptItem[] = [];
  for (const purpose of [...new Set(shown.map((r) => r.purpose))]) {
    const group = shown.filter((r) => r.purpose === purpose);
    const active = group.some((r) => receiptState(r, mine, events) === "active");
    const earliest = [...group].sort((a, b) => (a.capturedAt < b.capturedAt ? -1 : 1))[0];
    items.push({
      purpose,
      words: PURPOSE_WORDS[purpose] ?? purpose,
      channels: [...new Set(group.map((r) => CHANNEL_WORDS[r.channel] ?? r.channel))].join(" and "),
      when: formatWhen(new Date(earliest.capturedAt)),
      where,
      how: METHOD_WORDS[earliest.method] ?? "Recorded by the business",
      state: active ? "active" : "withdrawn",
      withdrawLabel: active ? "Withdraw" : null,
    });
  }
  return {
    state: "ready",
    message: "This is what you agreed to. You can change your mind at any time.",
    businessName: business.name,
    items,
    retention: RETENTION_WORDS,
    rights: RIGHTS_WORDS,
    grievanceContact: business.grievanceContact,
    canWithdrawAll: items.some((i) => i.state === "active"),
    withdrawAllLabel: "Withdraw everything",
    legal: "Not legal advice.",
  };
}

export interface WithdrawResult {
  ok: boolean;
  /** Redirect target after the POST. The confirmation shows on the receipt page itself. */
  location: string;
  status: 200 | 400 | 404;
  message: string;
}

/** One request: record the withdrawal, block the drafts, then send the person back to a page that confirms it (AC-R12.4a, AC-R12.4c). */
export async function withdrawAction(deps: ReceiptDeps, token: string, which: string): Promise<WithdrawResult> {
  const found = await receiptFor(deps, token);
  if (!found) return { ok: false, location: "/", status: 404, message: INVALID_LINK };
  const { workspaceId, first } = found;
  const mine = await deps.consent.receiptsForPerson(workspaceId, first.personId);
  const shownPurposes = new Set(mine.filter((r) => r.evidenceRef === first.evidenceRef).map((r) => r.purpose));
  const here = `/c/r/${encodeURIComponent(token)}`;
  if (which !== "all" && !shownPurposes.has(which as ConsentPurpose)) {
    return { ok: false, location: `${here}?error=choice`, status: 400, message: "That choice is not on your receipt." };
  }
  const business = await deps.business(workspaceId);
  if (!business) return { ok: false, location: "/", status: 404, message: INVALID_LINK };
  const purpose = which === "all" ? "all" : (which as ConsentPurpose);
  // A purpose that is already withdrawn is not recorded again; the visitor still gets the confirmation.
  const events = await deps.consent.eventsForReceipts(workspaceId, mine.map((r) => r.id));
  const stillHeld = (p: string): boolean => mine.filter((r) => r.purpose === p).some((r) => receiptState(r, mine, events) === "active");
  const anyHeld = which === "all" ? [...new Set(mine.map((r) => r.purpose))].some(stillHeld) : stillHeld(which);
  if (!anyHeld) {
    return { ok: true, location: `${here}?withdrawn=${encodeURIComponent(which)}&at=${encodeURIComponent(now(business.ctx).toISOString())}`, status: 200, message: "Withdrawn." };
  }
  const result = await deps.withdrawal.withdraw({ personId: first.personId, purpose, actor: `person:${first.personId}` }, business.ctx);
  return { ok: true, location: `${here}?withdrawn=${encodeURIComponent(which)}&at=${encodeURIComponent(result.at)}`, status: 200, message: "Withdrawn." };
}

export interface WithdrawalNotice {
  text: string;
}

/** The confirmation line for ?withdrawn=...&at=...; null for anything that is not a known purpose or "all" with a valid time. */
export function withdrawalNotice(withdrawn: string | undefined, at: string | undefined): WithdrawalNotice | null {
  if (!withdrawn || !at) return null;
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;
  const what = withdrawn === "all" ? "everything" : PURPOSE_WORDS[withdrawn as ConsentPurpose] ? PURPOSE_WORDS[withdrawn as ConsentPurpose].toLowerCase() : null;
  if (!what) return null;
  return { text: withdrawn === "all" ? `Done. You withdrew everything on ${formatWhen(when)}.` : `Done. On ${formatWhen(when)} you stopped us from this: ${what}.` };
}
