// Public consent pages: the Visitor_Form at /c/e/[eventToken] and the Receipt_Page with withdrawal at /c/r/[receiptToken]
// (tasks 15.2 and 15.3; AC-R12.3, AC-R12.4a, AC-R12.4c, AC-R12.5, AC-R12.5b, AC-R36.1, AC-R36.2, AC-R37.10, AC-R37.11, AC-R30.1,
// AC-R25.4, AC-R41.3; CR-01 task 44.1: AC-R2.3, AC-R38.1, AC-R38.2, AC-R38.3). Pure: ports in, view-models out.
// At a college fair the form first asks "Are you 18 or older?" (asked as its own step, a plain GET, so it works without script).
// A yes gives the usual form with the college fair purposes. A no gives a form that records only what the Guardian_Request
// needs: the student's name and their guardian's phone or email. No purpose is offered, the person is marked as under 18, and
// the student lands on the guardian link to forward (src/views/guardian.ts).
// CR2-R13.1 (W1-F1): after an adult's receipts are stored, each ticked purpose yields at most one waiting draft through
// composeDraft (origin visitor_qr, follow_up first); a refused or failing draft never fails the submit, and nothing is sent.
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
import { formatWhen, type Draft, type DraftStatus, type WithdrawalService } from "../modules/drafts/index.ts";
import type { BlockReason, ComposeDraftInput, ComposeResult } from "../modules/drafts/contracts.ts";
import { asksAge, COLLEGE_FAIR_TEMPLATE, type EventRow } from "./events.ts";
import { GUARDIAN_CONTACT_MAX, parseGuardianContact, type GuardianStore } from "../modules/guardian/index.ts";
import { givenOnReceipts, linkReceipts, type GivenValues, type HolderCandidates, type HolderStore } from "./holder.ts";
import { GUARDIAN_DRAFT_PURPOSE, GUARDIAN_PURPOSE } from "../modules/consent/gate/index.ts";
import { HANDSHAKE_TOKEN, type HandshakeLink, type HandshakePort } from "../modules/consent/handshake.ts";

/**
 * "invite" is the /admin member invite (CR-01 task 52.2) and "guardian" the Guardian_Request link (CR-01 task 44.1), resolved
 * through the same lookup as the consent tokens.
 */
export type TokenKind = "visitor_form" | "receipt" | "invite" | "guardian";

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
/** What a guardian's receipt covers (AC-R38.4, AC-R38.5), on the receipt page of a guardian_link receipt. */
export const GUARDIAN_PURPOSE_WORDS = "Follow up with you about admissions for the student you agreed for, and nothing else";
export const METHOD_WORDS: Record<Method, string> = {
  self_qr: "You ticked the box yourself on the sign-up form",
  card_given: "You gave us your card",
  staff_verbal: "You told a member of our staff",
  import_existing_conversation: "It came from a conversation you already had with us",
  guardian_link: "A parent or guardian agreed on their own link",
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

/**
 * Each box starts unticked (AC-R36.2). admissions_updates is offered for school or college events only. A college fair offers
 * its template's purposes (follow_up and admissions_updates), and only to a visitor who said they are 18 or older.
 */
export function offersFor(kind: EventRow["kind"]): Offer[] {
  if (kind === "college_fair") {
    const fair: Record<(typeof COLLEGE_FAIR_TEMPLATE.purposes)[number], Offer> = {
      follow_up: { id: "follow_up", purpose: "follow_up", label: "Follow up with me about what we talked about", channel: null },
      admissions_updates: { id: "admissions_updates", purpose: "admissions_updates", label: "Send me updates about admissions", channel: null },
    };
    return COLLEGE_FAIR_TEMPLATE.purposes.map((p) => fair[p]);
  }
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
  /**
   * A college fair visitor under 18 (AC-R38.2): the person and their Guardian_Request. Without it such a submit stores nothing
   * and is refused as unavailable.
   */
  guardian?: Pick<GuardianStore, "createMinor">;
  /**
   * Counts the stored form as one capture of the month, inside the form's transaction (CR1-R56.6, CR1-P11). It never refuses:
   * a visitor form over the capture limit is stored and counted. Optional so test doubles need not count.
   */
  countVisit?(workspaceId: string, ctx: WorkspaceContext): Promise<void>;
  /**
   * CR2-R13.1 (W1-F1): drafts for the purposes the visitor ticked, made through composeDraft after the receipts are stored.
   * Without it a submit makes no draft (the demo's booth simulation makes its own).
   */
  compose?: VisitorCompose;
  /**
   * CR2-R23.2 (W2-F4): the booth handshake. With it, `?capture=<token>` links the form to that Expo Mode capture; without it
   * (or for a used, expired or wrong-event token) the form is the plain booth form.
   */
  handshake?: HandshakePort;
  tx: TxRunner;
  powSecret: string;
  nowMs: () => number;
}

/** What the visitor form needs to make its drafts (CR2-R13.1). */
export interface VisitorCompose {
  /** composeDraft (src/modules/drafts/contracts.ts): the Consent_Gate, the injection and number checks; it never sends. */
  draft(input: ComposeDraftInput, ctx: WorkspaceContext): Promise<ComposeResult>;
  /** The person's drafts (DraftStore.forPerson), so a repeat submit does not add a second draft for the same purpose. */
  existing(workspaceId: string, personId: string): Promise<Pick<Draft, "purpose" | "status" | "origin">[]>;
  /** Told about a draft step that threw. The visitor's submit still succeeds: their receipts are already stored. */
  failed?(err: unknown): void;
}

/** The age step of a college fair (AC-R38.1): not asked, waiting for the answer, or answered. */
export type AgeStep = "none" | "ask" | "adult" | "minor";
export const AGE_QUESTION = "Are you 18 or older?";
export const AGE_ANSWERS = { adult: "Yes, I am 18 or older", minor: "No, I am under 18" } as const;

export interface VisitorFormView {
  state: "ready" | "invalid";
  /** "ask": show only the age question; "minor": the guardian form; "adult" or "none": the usual form. */
  age: AgeStep;
  message: string;
  businessName: string;
  eventName: string;
  noticeText: string;
  grievanceContact: string | null;
  offers: Offer[];
  /** Signed challenge for the proof of work. */
  challenge: string;
  legal: string;
  /**
   * CR2-R23.2 (W2-F4): the handshake token to post back as `capture`, only when it is valid for this event right now; null for
   * the plain booth form. The page shows nothing about the capture's person or anyone else (CR2-R23.3).
   */
  capture: string | null;
  /** The plain line shown with a valid handshake token, or null. It names no one. */
  handshakeLine: string | null;
}

/** What a visitor sees on a form opened from the rep's handshake code. It names no one (CR2-R23.3). */
export const HANDSHAKE_LINE = "This form is for the conversation you just had at the stand. What you tick here is recorded with it.";

const INVALID_FORM: VisitorFormView = {
  state: "invalid",
  age: "none",
  message: INVALID_LINK,
  businessName: "",
  eventName: "",
  noticeText: "",
  grievanceContact: null,
  offers: [],
  challenge: "",
  legal: "Not legal advice.",
  capture: null,
  handshakeLine: null,
};

/**
 * The handshake token of `raw` when it resolves, for the form's own workspace and event, to an unused token before its expiry.
 * Anything else is null, and the form is the plain booth form with nothing that says why (CR2-R23.2). A lookup error counts as
 * no link, the same as a bad token.
 */
async function handshakeFor(deps: Pick<VisitorDeps, "handshake">, workspaceId: string, eventId: string, raw: unknown): Promise<{ token: string; link: HandshakeLink } | null> {
  const token = typeof raw === "string" && HANDSHAKE_TOKEN.test(raw) ? raw : null;
  if (!token || !deps.handshake) return null;
  try {
    const link = await deps.handshake.resolve(workspaceId, eventId, hashToken(token));
    return link ? { token, link } : null;
  } catch {
    return null;
  }
}

async function eventFor(deps: Pick<VisitorDeps, "resolver" | "loadEvent">, token: string): Promise<{ workspaceId: string; ec: EventContext } | null> {
  if (typeof token !== "string" || token.length < 16 || token.length > 64) return null;
  const hit = await deps.resolver.resolve("visitor_form", hashToken(token));
  if (!hit) return null;
  const ec = await deps.loadEvent(hit.workspaceId, hit.targetId);
  return ec ? { workspaceId: hit.workspaceId, ec } : null;
}

/** The age step from the page's `?age=` (a college fair only); anything else asks the question again. */
export function ageStepOf(kind: EventRow["kind"], answer: string | undefined): AgeStep {
  if (!asksAge(kind)) return "none";
  return answer === "adult" || answer === "minor" ? answer : "ask";
}

const FORM_MESSAGES: Record<AgeStep, string> = {
  none: "Tell us who you are and tick only what you are happy with. Nothing is ticked for you.",
  adult: "Tell us who you are and tick only what you are happy with. Nothing is ticked for you.",
  ask: "Before anything else, tell us your age group. If you are under 18, we ask a parent or guardian first.",
  minor:
    "Because you are under 18, we take only your name and the phone number or email address of your parent or guardian. " +
    "Nothing else is recorded, and nobody contacts you until they agree.",
};

export async function visitorFormView(deps: VisitorDeps, token: string, opts: { age?: string; capture?: string } = {}): Promise<VisitorFormView> {
  const found = await eventFor(deps, token);
  if (!found) return INVALID_FORM;
  const { event, business } = found.ec;
  const age = ageStepOf(event.kind, opts.age);
  // CR2-R23.2: the handshake is checked on every view, so a token used or expired since the QR opened gives the plain form.
  const hs = await handshakeFor(deps, found.workspaceId, event.id, opts.capture);
  return {
    capture: hs ? hs.token : null,
    handshakeLine: hs ? HANDSHAKE_LINE : null,
    state: "ready",
    age,
    message: FORM_MESSAGES[age],
    businessName: business.name,
    eventName: event.name,
    noticeText: event.noticeText,
    grievanceContact: business.grievanceContact,
    // No purpose for a minor (AC-R38.2), and none before the age is answered.
    offers: age === "ask" || age === "minor" ? [] : offersFor(event.kind),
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
  /** College fair only: "adult" or "minor", the answer to "Are you 18 or older?" (AC-R38.1). */
  age?: string;
  /** College fair, under 18 only: the guardian's phone or email (AC-R38.2). */
  guardianContact?: string;
  /** CR2-R23.2 (W2-F4): the handshake token from `?capture=`, posted back by the form; ignored unless it is valid. */
  capture?: string;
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
  age: "Answer whether you are 18 or older before you send the form.",
  guardian: "Enter the phone number (with the country code) or the email address of your parent or guardian.",
  unavailable: "The form could not be sent right now. Try again.",
};

/** The fixed words for a ?error= code, or null when the code is unknown. */
export const formErrorText = (code: string | undefined): string | null => (code && Object.hasOwn(FORM_ERRORS, code) ? FORM_ERRORS[code] : null);

/**
 * A receipt for an adult, or for a college fair visitor under 18 the Guardian_Request's link token (no receipt, AC-R38.2).
 */
export type VisitorResult =
  | { ok: true; kind: "receipt"; receiptToken: string; receiptCount: number; drafts: VisitorDraftOutcome[] }
  | { ok: true; kind: "guardian"; guardianToken: string; personId: string }
  | { ok: false; error: string; code: string; status: 400 | 404 };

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
  // AC-R2.3, AC-R38.1: at a college fair the age answer is required, and a no takes the guardian path.
  const fair = asksAge(ec.event.kind);
  const age = fair ? input.age : undefined;
  if (fair && age !== "adult" && age !== "minor") return { ok: false, error: FORM_ERRORS.age, code: "age", status: 400 };
  if (!fair && input.age !== undefined && input.age !== "") return { ok: false, error: GENERIC_REJECTION, code: "rejected", status: 400 };
  if (age === "minor") return submitMinor(deps, workspaceId, ec, name, input);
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
  const visitor = { name, organisation: organisation === "" ? null : organisation, phone, email };
  // CR2-R23.2 (W2-F4): a valid handshake token links this submit to the rep's capture; anything else is the plain booth form.
  const hs = await handshakeFor(deps, workspaceId, ec.event.id, input.capture);
  // One transaction: a failure leaves no Person, no receipt and no token, and the handshake token stays unused.
  const { personId, receipts } = await deps.tx.run(workspaceId, async () => {
    const linked = hs && deps.handshake ? await deps.handshake.claim(workspaceId, hs.link, visitor, ctx) : null;
    const personId = linked ?? (await deps.people.ensure(workspaceId, visitor, { via: "visitor_form", ctx }));
    // The visitor's own basis (self_qr), on the capture's person when the handshake linked one (CR2-R23.2).
    const evidenceRef = `event:${ec.event.id};form:${randomUUID()}${linked && hs ? `;capture:${hs.link.captureId}` : ""}`;
    const made = await deps.recorderFor(ec.business.signingKeyId).recordSelfQr({ personId, noticeVersion: ec.event.noticeVersion, personal, ticks, evidenceRef }, ctx);
    if (made.length === 0) throw new Error("no receipt was recorded");
    await deps.issueReceiptToken(workspaceId, made[0].id, hash);
    await deps.countVisit?.(workspaceId, ctx);
    return { personId, receipts: made };
  });
  // After the commit, so a draft that is refused or fails never undoes the visitor's receipts (CR2-R13.1).
  const drafts = deps.compose ? await visitorDrafts(deps.compose, workspaceId, personId, ticks, ctx) : [];
  return { ok: true, kind: "receipt", receiptToken, receiptCount: receipts.length, drafts };
}

/* ---------------------------------------------------------------- Visitor drafts (CR2-R13.1, W1-F1) */

/**
 * The fixed text of each purpose's visitor draft. The Web process has no AI writer, so composeDraft gets this body. It holds
 * no number, so the number check passes with no sources, and no name, so nothing typed on the form ends up in it. The rep
 * edits it on the Approval desk before handing it over; composeDraft adds the sender, the stop line and the receipt link.
 */
export const VISITOR_DRAFTS: Record<ConsentPurpose, { subject: string; body: string }> = {
  follow_up: {
    subject: "Following up on our conversation",
    body: "Thank you for stopping by our stand and for asking us to follow up. When would be a good time to talk about what you were looking for?",
  },
  event_updates: {
    subject: "Updates about the event",
    body: "Thank you for asking for updates about the event where we met. We will write when there is news about it, and only about it.",
  },
  marketing_email: {
    subject: "Our news and offers",
    body: "Thank you for asking for our news and offers by email. We will write when we have something useful to share.",
  },
  marketing_whatsapp: {
    subject: "Our news and offers",
    body: "Thank you for asking for our news and offers on WhatsApp. We will message you when we have something useful to share.",
  },
  admissions_updates: {
    subject: "Updates about admissions",
    body: "Thank you for asking for updates about admissions. We will share the next steps and dates as they are announced.",
  },
};

/** What happened to one ticked purpose: a draft was made, an earlier one still waits, the gate refused, or the step failed. */
export interface VisitorDraftOutcome {
  purpose: ConsentPurpose;
  outcome: "made" | "kept" | "blocked" | "failed";
  /** The channel of the draft made, or of the last channel tried; null when none was tried. */
  channel: Channel | null;
  draftId?: string;
  reason?: BlockReason;
}

/** WhatsApp first when the visitor gave a phone number for the purpose, then email. */
const CHANNEL_ORDER: readonly Channel[] = ["whatsapp", "email"];
/** A visitor draft that a person has not handed over yet: a repeat submit leaves it as it is. */
const PENDING: ReadonlySet<DraftStatus> = new Set<DraftStatus>(["waiting", "approved"]);

/** The ticked purposes once each, follow_up first, then in the order the ticks were recorded. */
export function draftOrder(ticks: readonly { purpose: ConsentPurpose }[]): ConsentPurpose[] {
  const purposes = [...new Set(ticks.map((t) => t.purpose))];
  return [...purposes.filter((p) => p === "follow_up"), ...purposes.filter((p) => p !== "follow_up")];
}

/**
 * At most one waiting draft per ticked purpose, origin visitor_qr. A purpose that already has a visitor draft waiting or
 * approved for this person is kept as it is. A refusal (no channel, no basis, a minor) or a throw is recorded and the next
 * purpose goes on; nothing is sent. When the person's drafts cannot be read, no draft is made, so a repeat cannot double up.
 */
export async function visitorDrafts(
  c: VisitorCompose,
  workspaceId: string,
  personId: string,
  ticks: readonly { purpose: ConsentPurpose; channel: Channel }[],
  ctx: WorkspaceContext,
): Promise<VisitorDraftOutcome[]> {
  const purposes = draftOrder(ticks);
  let pending: Set<ConsentPurpose>;
  try {
    const existing = await c.existing(workspaceId, personId);
    pending = new Set(existing.filter((d) => d.origin === "visitor_qr" && PENDING.has(d.status)).map((d) => d.purpose));
  } catch (e) {
    c.failed?.(e);
    return purposes.map((purpose) => ({ purpose, outcome: "failed", channel: null }));
  }
  const out: VisitorDraftOutcome[] = [];
  for (const purpose of purposes) {
    if (pending.has(purpose)) {
      out.push({ purpose, outcome: "kept", channel: null });
      continue;
    }
    const text = VISITOR_DRAFTS[purpose];
    let result: VisitorDraftOutcome = { purpose, outcome: "failed", channel: null };
    for (const channel of CHANNEL_ORDER.filter((ch) => ticks.some((t) => t.purpose === purpose && t.channel === ch))) {
      try {
        const r = await c.draft({ personId, purpose, channel, origin: "visitor_qr", body: text.body, ...(channel === "email" ? { subject: text.subject } : {}) }, ctx);
        if (r.ok) {
          result = { purpose, outcome: "made", channel, draftId: r.draft.id };
          break;
        }
        result = { purpose, outcome: "blocked", channel, reason: r.blocked.reason };
      } catch (e) {
        c.failed?.(e);
        result = { purpose, outcome: "failed", channel };
      }
    }
    out.push(result);
  }
  return out;
}

/**
 * AC-R38.2: a college fair visitor who said they are under 18. Only the name and the guardian's phone or email are taken; a
 * ticked box, an organisation or the student's own contact is refused, so nothing beyond the Guardian_Request is ever stored.
 * The person (minor_flag set), the request and its token are written in one transaction.
 */
async function submitMinor(deps: VisitorDeps, workspaceId: string, ec: EventContext, name: string, input: VisitorInput): Promise<VisitorResult> {
  const extra = [input.phone, input.email, input.organisation].some((v) => (v ?? "").trim() !== "") || (input.ticked ?? []).length > 0;
  if (extra) return { ok: false, error: GENERIC_REJECTION, code: "rejected", status: 400 };
  if (name === "" || name.length > FIELD_MAX) return { ok: false, error: FORM_ERRORS.name, code: "name", status: 400 };
  const contact = parseGuardianContact(input.guardianContact);
  if (!contact) return { ok: false, error: FORM_ERRORS.guardian, code: "guardian", status: 400 };
  if (!deps.guardian) return { ok: false, error: FORM_ERRORS.unavailable, code: "unavailable", status: 400 };
  const guardian = deps.guardian;
  const made = await deps.tx.run(workspaceId, async () => {
    const m = await guardian.createMinor(workspaceId, { name, eventId: ec.event.id, contact }, ec.business.ctx);
    await deps.countVisit?.(workspaceId, ec.business.ctx);
    return m;
  });
  return { ok: true, kind: "guardian", guardianToken: made.token, personId: made.personId };
}

/** The longest guardian contact the form takes (the input's maxLength). */
export const GUARDIAN_FIELD_MAX = GUARDIAN_CONTACT_MAX;

/* ---------------------------------------------------------------- Receipt_Page */

export interface ReceiptDeps {
  resolver: PublicResolver;
  consent: ConsentStore;
  /** One receipt by id, for the token's target. */
  receiptById(workspaceId: string, receiptId: string): Promise<SignedReceipt | null>;
  business(workspaceId: string): Promise<BusinessInfo | null>;
  loadEvent(workspaceId: string, eventId: string): Promise<EventContext | null>;
  withdrawal: WithdrawalService;
  /** The holder's values for matching against the receipts' salted hashes (src/views/holder.ts). Without it no value is shown. */
  holder?: Pick<HolderStore, "candidates">;
  /** Verifies the workspace's stored ledger, for the "Live record and erasure check" card (CR1-R41.3). Without it: not checked. */
  chainCheck?(workspaceId: string): Promise<ChainCheck>;
  /** True for a live demo copy, where "Erase my personal details" erases at once (CR1-R42.3). Without it: not a demo copy. */
  isDemoCopy?(workspaceId: string): Promise<boolean>;
}

/** The result of verifying the stored ledger: `brokenAt` is the first broken seq, or null when it verifies. */
export interface ChainCheck {
  ok: boolean;
  brokenAt: number | null;
}

/** One ledger event of the link's receipts, for the live record card ("the new withdraw event", CR1-R41.4). */
export interface LinkEvent {
  seq: number;
  kind: ConsentEvent["kind"];
  purpose: ConsentPurpose | null;
  at: string;
  hash: string;
}

export interface ReceiptItem {
  purpose: ConsentPurpose;
  words: string;
  channels: string;
  when: string;
  where: string;
  how: string;
  state: "active" | "withdrawn" | "erased";
  /** Label of this purpose's Withdraw button, or null once it is withdrawn. */
  withdrawLabel: string | null;
  /** The receipt "Withdraw this purpose" posts as `receiptId` (OD-B = A): the newest active receipt of the purpose on this link. */
  receiptId: string | null;
  /** When the purpose was last withdrawn (ISO), for "Withdrawn just now"; null unless the purpose is withdrawn. */
  withdrawnAt: string | null;
}

export interface ReceiptPageView {
  state: "ready" | "invalid";
  message: string;
  businessName: string;
  /** True once erase_person ran for the holder (AC-R40.6): the receipts keep their public fields, the person's details are gone. */
  erased: boolean;
  items: ReceiptItem[];
  retention: string;
  rights: string[];
  grievanceContact: string | null;
  canWithdrawAll: boolean;
  withdrawAllLabel: string;
  legal: string;
  /** The receipt the link was issued for, its signed digest and key id ("" on an invalid link). */
  receiptId: string;
  payloadDigest: string;
  keyId: string;
  /** Values proven by the receipts' own salted hashes; empty after an erasure. */
  holder: GivenValues;
  /** Ledger events of the link's receipts, oldest first. */
  events: LinkEvent[];
  /** The stored ledger's check, or null when it was not run. */
  chain: ChainCheck | null;
  /** A live demo copy: the erase button erases at once instead of recording a request (OD-K = A). */
  demo: boolean;
}

export const RETENTION_WORDS =
  "We keep your details while you are happy to be contacted, and for 365 days after that. If you withdraw, we delete them 30 days later unless the law requires us to keep them. The record of what you agreed to is kept for 7 years as proof.";
export const RIGHTS_WORDS = [
  "Access: ask what we hold about you.",
  "Correction: ask us to fix anything that is wrong.",
  "Erasure: ask us to delete your details with Erase my personal details on this page, or through the grievance contact.",
  "Grievance: tell us if you are unhappy about how your details are used.",
];

const INVALID_RECEIPT: ReceiptPageView = {
  state: "invalid",
  message: INVALID_LINK,
  businessName: "",
  erased: false,
  items: [],
  retention: "",
  rights: [],
  grievanceContact: null,
  canWithdrawAll: false,
  withdrawAllLabel: "Withdraw everything",
  legal: "Not legal advice.",
  receiptId: "",
  payloadDigest: "",
  keyId: "",
  holder: {},
  events: [],
  chain: null,
  demo: false,
};

/**
 * A purpose is withdrawn when a `withdrawn` event for the person's receipts of that purpose follows this receipt's grant. A receipt
 * with an `erased` event is erased: its personal fields and salts are gone and it grants nothing (AC-R40.6).
 */
export function receiptState(receipt: SignedReceipt, sameWho: SignedReceipt[], events: ConsentEvent[]): "active" | "withdrawn" | "erased" {
  if (events.some((e) => e.receiptId === receipt.id && e.kind === "erased")) return "erased";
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
  const events = await deps.consent.eventsForReceipts(workspaceId, mine.map((r) => r.id));
  const evId = eventIdOf(first.evidenceRef);
  const ec = evId ? await deps.loadEvent(workspaceId, evId) : null;
  const where = ec ? `${ec.event.name}${ec.event.venue ? `, ${ec.event.venue}` : ""}` : "In person";
  const [candidates, chain, demo] = await Promise.all([
    deps.holder ? deps.holder.candidates(workspaceId, first.personId) : Promise.resolve(null),
    deps.chainCheck ? deps.chainCheck(workspaceId) : Promise.resolve(null),
    deps.isDemoCopy ? deps.isDemoCopy(workspaceId) : Promise.resolve(false),
  ]);
  return buildReceiptPage({ business, first, mine, events, where, candidates, chain, demo });
}

export interface ReceiptPageInput {
  business: Pick<BusinessInfo, "name" | "grievanceContact">;
  /** The receipt the link was issued for. */
  first: SignedReceipt;
  /** Every receipt of the person, so a withdrawal on another of their receipts for the same purpose counts. */
  mine: SignedReceipt[];
  /** Events of `mine`. */
  events: ConsentEvent[];
  where: string;
  candidates: HolderCandidates | null;
  chain: ChainCheck | null;
  demo?: boolean;
}

/**
 * The Receipt_Page model from what the link's receipts hold (pure; the sample passport on `/trust` uses it too). The holder's
 * values are shown only when a receipt's salted hash proves they were given on this link (src/views/holder.ts, N-07).
 */
export function buildReceiptPage(i: ReceiptPageInput): ReceiptPageView {
  const { first, mine, events, where } = i;
  const shown = linkReceipts(mine, first);
  const shownIds = new Set(shown.map((r) => r.id));
  // erase_person erases the person, so an `erased` event on any of their receipts means their details are gone (AC-R40.6).
  const erased = events.some((e) => e.kind === "erased");
  const items: ReceiptItem[] = [];
  for (const purpose of [...new Set(shown.map((r) => r.purpose))]) {
    const group = shown.filter((r) => r.purpose === purpose);
    const states = group.map((r) => receiptState(r, mine, events));
    const activeOnes = group.filter((_, k) => states[k] === "active");
    const state = activeOnes.length > 0 ? "active" : states.every((s) => s === "erased") ? "erased" : "withdrawn";
    const earliest = [...group].sort((a, b) => (a.capturedAt < b.capturedAt ? -1 : 1))[0];
    const newestActive = [...activeOnes].sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : -1))[0];
    const samePurpose = new Set(mine.filter((r) => r.purpose === purpose).map((r) => r.id));
    const lastWithdrawal = events.filter((e) => e.kind === "withdrawn" && samePurpose.has(e.receiptId)).sort((a, b) => b.seq - a.seq)[0];
    items.push({
      purpose,
      words: earliest.method === "guardian_link" ? GUARDIAN_PURPOSE_WORDS : (PURPOSE_WORDS[purpose] ?? purpose),
      channels: [...new Set(group.map((r) => CHANNEL_WORDS[r.channel] ?? r.channel))].join(" and "),
      when: formatWhen(new Date(earliest.capturedAt)),
      where,
      how: METHOD_WORDS[earliest.method] ?? "Recorded by the business",
      state,
      withdrawLabel: state === "active" ? "Withdraw this purpose" : null,
      receiptId: newestActive ? newestActive.id : null,
      withdrawnAt: state === "withdrawn" && lastWithdrawal ? lastWithdrawal.at : null,
    });
  }
  const given = erased ? {} : givenOnReceipts(shown, i.candidates);
  const linkEvents = events.filter((e) => shownIds.has(e.receiptId)).sort((a, b) => a.seq - b.seq);
  const purposeOf = new Map(shown.map((r) => [r.id, r.purpose]));
  return {
    state: "ready",
    message: erased
      ? "Your personal details were erased. The signed record of what you agreed to stays, without them, as proof."
      : "This is what you agreed to. You can change your mind at any time.",
    businessName: i.business.name,
    erased,
    items,
    retention: RETENTION_WORDS,
    rights: RIGHTS_WORDS,
    grievanceContact: i.business.grievanceContact,
    canWithdrawAll: items.some((x) => x.state === "active"),
    withdrawAllLabel: "Withdraw everything",
    legal: "Not legal advice.",
    receiptId: first.id,
    payloadDigest: first.payloadDigest,
    keyId: first.keyId,
    holder: given,
    events: linkEvents.map((e) => ({ seq: e.seq, kind: e.kind, purpose: purposeOf.get(e.receiptId) ?? null, at: e.at, hash: e.hash })),
    chain: i.chain,
    demo: i.demo === true,
  };
}

export interface WithdrawResult {
  ok: boolean;
  /** Redirect target after the POST. The confirmation shows on the receipt page itself. */
  location: string;
  status: 200 | 400 | 404;
  message: string;
}

/**
 * One request: record the withdrawal, block the drafts, then send the person back to a page that confirms it (AC-R12.4a, AC-R12.4c).
 * `receiptId` ("Withdraw this purpose", OD-B = A) limits the withdrawal to that receipt. It must be one of the receipts issued with
 * this link; `which` may then be empty or must name that receipt's purpose. "all" keeps the per-person withdrawal.
 */
export async function withdrawAction(deps: ReceiptDeps, token: string, requested: string, receiptId?: string): Promise<WithdrawResult> {
  const found = await receiptFor(deps, token);
  if (!found) return { ok: false, location: "/", status: 404, message: INVALID_LINK };
  const { workspaceId, first } = found;
  const mine = await deps.consent.receiptsForPerson(workspaceId, first.personId);
  const shown = mine.filter((r) => r.evidenceRef === first.evidenceRef);
  const shownPurposes = new Set(shown.map((r) => r.purpose));
  const here = `/c/r/${encodeURIComponent(token)}`;
  const refuse: WithdrawResult = { ok: false, location: `${here}?error=choice`, status: 400, message: "That choice is not on your receipt." };
  const target = receiptId ? shown.find((r) => r.id === receiptId) : undefined;
  if (receiptId && (!target || requested === "all" || (requested !== "" && requested !== target.purpose))) return refuse;
  const which: string = target ? target.purpose : requested;
  if (which !== "all" && !shownPurposes.has(which as ConsentPurpose)) return refuse;
  const business = await deps.business(workspaceId);
  if (!business) return { ok: false, location: "/", status: 404, message: INVALID_LINK };
  const purpose = which === "all" ? "all" : (which as ConsentPurpose);
  // A purpose that is already withdrawn is not recorded again; the visitor still gets the confirmation.
  const events = await deps.consent.eventsForReceipts(workspaceId, mine.map((r) => r.id));
  const stillHeld = (p: string): boolean => mine.filter((r) => r.purpose === p).some((r) => receiptState(r, mine, events) === "active");
  const anyHeld = target ? receiptState(target, mine, events) === "active" : which === "all" ? [...new Set(mine.map((r) => r.purpose))].some(stillHeld) : stillHeld(which);
  if (!anyHeld) {
    return { ok: true, location: `${here}?withdrawn=${encodeURIComponent(which)}&at=${encodeURIComponent(now(business.ctx).toISOString())}`, status: 200, message: "Withdrawn." };
  }
  const result = await deps.withdrawal.withdraw(
    { personId: first.personId, purpose, actor: `person:${first.personId}`, ...(target ? { receiptId: target.id } : {}) },
    business.ctx,
  );
  // CR2-R25.1 (W2-F3): a guardian's receipt also covers the admissions update drafted to them (the Consent_Gate reads the
  // guardian_link receipt for it). Withdrawing that receipt's purpose blocks those drafts at once too; no receipt of
  // admissions_updates exists, so nothing more is recorded on the ledger. "all" already blocks every draft.
  if (purpose === GUARDIAN_PURPOSE && shown.some((r) => r.method === "guardian_link" && r.purpose === GUARDIAN_PURPOSE)) {
    await deps.withdrawal.withdraw({ personId: first.personId, purpose: GUARDIAN_DRAFT_PURPOSE, actor: `person:${first.personId}` }, business.ctx);
  }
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
