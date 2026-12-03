// The guardian page /c/g/[token] and the staff side of Guardian_Requests (CR-01 task 44.1, original task 42.2; CR1-R46.1,
// AC-R12.9, AC-R38.3, AC-R38.4, AC-R38.5, AC-R38.9, PRD 10.3). Pure: ports in, view-models out.
//
// The page explains in plain words what the student did and what the guardian is asked to confirm: follow-ups about
// admissions, and nothing else. The guardian confirms with their name and their relation to the student. That records a
// guardian_link receipt (purpose follow_up, the narrowest purpose, AC-R38.5) with the `guardian` field, appends it to the
// ledger, marks the request confirmed and issues a receipt link, all in one transaction. An expired link is refused with the
// reason and the request is marked expired (AC-R38.9). Opened with `?new=1` (the student, straight after the form), the page
// shows the link to forward instead of the form. The App sends nothing.
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { hashToken, newToken } from "../platform/security/tokens.ts";
import type { TxRunner } from "../platform/tenancy/index.ts";
import type { BasisRecorder } from "../modules/consent/gate/basis.ts";
import type { SignedReceipt } from "../modules/consent/types.ts";
import { formatWhen } from "../modules/drafts/index.ts";
import {
  channelOf,
  effectiveStatus,
  GUARDIAN_CREATE_ERRORS,
  GUARDIAN_NAME_MAX,
  GUARDIAN_RELATIONS,
  GUARDIAN_STATUS_WORDS,
  GuardianRequestError,
  guardianToken,
  guardianUrl,
  isRelation,
  maskContact,
  parseGuardianContact,
  RELATION_LABELS,
  type GuardianCreateError,
  type GuardianRelation,
  type GuardianRequest,
  type GuardianStatus,
  type GuardianStore,
} from "../modules/guardian/index.ts";
import { CHANNEL_WORDS, INVALID_LINK, type BusinessInfo, type EventContext, type PublicResolver } from "./public-consent.ts";
import { guardianShare, type GuardianShare } from "./guardian-share.ts";

export interface GuardianPerson {
  name: string;
  status: "active" | "withdrawn" | "erased";
  minor: boolean;
}

export interface GuardianPageDeps {
  resolver: PublicResolver;
  store: Pick<GuardianStore, "get" | "markExpired" | "markConfirmed">;
  business(workspaceId: string): Promise<BusinessInfo | null>;
  loadEvent(workspaceId: string, eventId: string): Promise<EventContext | null>;
  person(workspaceId: string, personId: string): Promise<GuardianPerson | null>;
  recorderFor(signingKeyId: string): Pick<BasisRecorder, "recordGuardianLink">;
  /** The confirmation's receipt. */
  receipt(workspaceId: string, receiptId: string): Promise<SignedReceipt | null>;
  /** Stores a receipt token's hash (kind `receipt`) for the guardian's receipt link. */
  issueReceiptToken(workspaceId: string, receiptId: string, tokenHash: Buffer): Promise<void>;
  tx: TxRunner;
  baseUrl: string;
  /** Derives the link token again for the student's view (guardianToken). */
  masterKey: string;
  /** The system clock, injectable for tests; the workspace's clock offset applies on top (now). */
  system?: () => Date;
}

export type GuardianPageState = "invalid" | "closed" | "expired" | "pending" | "confirmed";

export interface GuardianReceiptView {
  when: string;
  /** "Kavita Patel, parent", or a plain line once the details were erased. */
  by: string;
  what: string;
  channel: string;
  receiptId: string;
  payloadDigest: string;
  keyId: string;
  /** The guardian's own receipt page, straight after they confirm; null on a later visit (tokens are stored as hashes only). */
  receiptLink: string | null;
}

export interface GuardianPageView {
  state: GuardianPageState;
  title: string;
  message: string;
  businessName: string;
  grievanceContact: string | null;
  studentName: string | null;
  /** Where and when the student met the business. */
  metAt: string | null;
  /** "Valid until 16 Dec at 10:00." */
  validUntil: string | null;
  /** What the student did, in plain words. */
  studentDid: string[];
  /** What the guardian is asked to confirm. */
  asks: string[];
  /** What the guardian is not asked for, and never gets. */
  never: string[];
  /** How the business would contact them: "On WhatsApp, at +91 ••••• ••012." */
  contactLine: string | null;
  relations: { value: GuardianRelation; label: string }[];
  /** The student's view (?new=1): the link to forward, with no confirmation form. */
  forStudent: boolean;
  link: string | null;
  /** The student's view: "Share on WhatsApp" and the link's QR beside Copy (CR2-R13.2); null otherwise. */
  share: GuardianShare | null;
  receipt: GuardianReceiptView | null;
  legal: string;
}

const BLANK: Omit<GuardianPageView, "state" | "title" | "message"> = {
  businessName: "",
  grievanceContact: null,
  studentName: null,
  metAt: null,
  validUntil: null,
  studentDid: [],
  asks: [],
  never: [],
  contactLine: null,
  relations: [],
  forStudent: false,
  link: null,
  share: null,
  receipt: null,
  legal: "Not legal advice.",
};

const INVALID_PAGE: GuardianPageView = { ...BLANK, state: "invalid", title: "This link is not valid", message: INVALID_LINK };

/** The fixed words for the guardian page's `?error=` codes; anything else shows nothing. */
export const GUARDIAN_FORM_ERRORS = {
  name: `Enter your full name, up to ${GUARDIAN_NAME_MAX} characters.`,
  relation: "Choose how you are related to the student.",
  agree: "Tick the box to confirm that you are their parent or guardian and that you agree.",
  rejected: "The form could not be sent. Check your answers and try again.",
  unavailable: "Your answer could not be saved right now. Try again.",
} as const;
export type GuardianFormError = keyof typeof GUARDIAN_FORM_ERRORS;
export const guardianFormErrorText = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(GUARDIAN_FORM_ERRORS, code) ? GUARDIAN_FORM_ERRORS[code as GuardianFormError] : null;

const RECEIPT_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

interface Found {
  workspaceId: string;
  request: GuardianRequest;
  business: BusinessInfo;
  person: GuardianPerson | null;
  event: EventContext | null;
}

async function requestFor(deps: GuardianPageDeps, token: string): Promise<Found | null> {
  if (typeof token !== "string" || token.length < 16 || token.length > 64) return null;
  const hit = await deps.resolver.resolve("guardian", hashToken(token));
  if (!hit) return null;
  const request = await deps.store.get(hit.workspaceId, hit.targetId);
  if (!request) return null;
  const business = await deps.business(hit.workspaceId);
  if (!business) return null;
  const [person, event] = await Promise.all([deps.person(hit.workspaceId, request.personId), request.eventId ? deps.loadEvent(hit.workspaceId, request.eventId) : Promise.resolve(null)]);
  return { workspaceId: hit.workspaceId, request, business, person, event };
}

const actorOf = (r: GuardianRequest): string => `guardian:${r.id}`;
const metAtOf = (e: EventContext | null): string | null => (e ? `${e.event.name}${e.event.venue ? `, ${e.event.venue}` : ""}` : null);

/** The plain explanation of the request (AC-R12.9, PRD 10.3): what happened, what is asked and what is never asked. */
function explain(f: Found, at: Date): Omit<GuardianPageView, "state" | "title" | "message" | "forStudent" | "link" | "receipt"> {
  const student = f.person?.name ?? "the student";
  const business = f.business.name;
  const met = metAtOf(f.event);
  return {
    ...BLANK,
    businessName: business,
    grievanceContact: f.business.grievanceContact,
    studentName: f.person?.name ?? null,
    metAt: met,
    validUntil: `Valid until ${formatWhen(new Date(f.request.expiresAt))}.`,
    studentDid: [
      `${student} met ${business}${met ? ` at ${met}` : ""} and asked to hear from them.`,
      `${student} told us they are under 18, so we recorded only their name and your contact, which they gave us.`,
      `We have not contacted ${student}, and we will not until you agree.`,
    ],
    asks: [
      `That ${business} may follow up about admissions for ${student}.`,
      "Follow-ups come to you, at the contact shown below, and you can withdraw at any time.",
    ],
    never: [
      "No news, offers or other marketing.",
      "No event updates and no messages about anything other than admissions.",
      "Nothing is sent by this App: any message is sent by a member of staff from their own WhatsApp or mail app.",
    ],
    contactLine: f.request.contact ? `On ${CHANNEL_WORDS[channelOf(f.request.contact)]}, at ${maskContact(f.request.contact)}.` : null,
    relations: GUARDIAN_RELATIONS.map((value) => ({ value, label: RELATION_LABELS[value] })),
    // `at` is the workspace Clock reading the view was built at; only the validity line depends on it.
    ...(at.getTime() >= Date.parse(f.request.expiresAt) ? { validUntil: `This link expired on ${formatWhen(new Date(f.request.expiresAt))}.` } : {}),
  };
}

async function receiptView(deps: GuardianPageDeps, f: Found, receiptToken: string | null): Promise<GuardianReceiptView | null> {
  if (!f.request.receiptId) return null;
  const receipt = await deps.receipt(f.workspaceId, f.request.receiptId);
  if (!receipt) return null;
  const g = f.request.guardian;
  const relation = g ? RELATION_LABELS[g.relation].toLowerCase() : "guardian";
  return {
    when: formatWhen(new Date(receipt.capturedAt)),
    by: g?.name ? `${g.name}, ${relation}` : `Their ${relation}. The name was erased.`,
    what: `${f.business.name} may follow up about admissions for ${f.person?.name ?? "the student"}, and nothing else.`,
    channel: CHANNEL_WORDS[receipt.channel],
    receiptId: receipt.id,
    payloadDigest: receipt.payloadDigest,
    keyId: receipt.keyId,
    receiptLink: receiptToken && RECEIPT_TOKEN.test(receiptToken) ? `/c/r/${encodeURIComponent(receiptToken)}` : null,
  };
}

/**
 * The guardian page. Opening an expired link marks the request expired (AC-R38.9); every other state only reads.
 * `opts.new`: the student's view. `opts.receipt`: the receipt token the confirmation redirect carries.
 */
export async function guardianPageView(deps: GuardianPageDeps, token: string, opts: { new?: string; receipt?: string } = {}): Promise<GuardianPageView> {
  const f = await requestFor(deps, token);
  if (!f) return INVALID_PAGE;
  const at = now(f.business.ctx, deps.system);
  const status = effectiveStatus(f.request, at);
  const base = explain(f, at);
  if (status === "confirmed") {
    return {
      ...base,
      state: "confirmed",
      title: "Confirmed",
      message: "Thank you. This is the record of what you agreed to.",
      forStudent: false,
      link: null,
      receipt: await receiptView(deps, f, opts.receipt ?? null),
    };
  }
  if (!f.person || f.person.status !== "active" || !f.person.minor || !f.request.contact) {
    return { ...INVALID_PAGE, state: "closed", title: "This request is closed", message: "This request can no longer be answered. Nothing was recorded from this link.", businessName: f.business.name, grievanceContact: f.business.grievanceContact };
  }
  if (status === "expired") {
    if (f.request.status === "pending") await deps.store.markExpired(f.workspaceId, f.request.id, actorOf(f.request), f.business.ctx);
    return {
      ...base,
      state: "expired",
      title: "This link has expired",
      message: `This link was valid for 14 days and expired on ${formatWhen(new Date(f.request.expiresAt))}, so it can no longer be used. Nothing was recorded from it. Ask ${f.business.name} for a new link.`,
      asks: [],
      never: [],
      forStudent: false,
      link: null,
      receipt: null,
    };
  }
  const forStudent = opts.new === "1";
  const link = forStudent ? guardianUrl(deps.baseUrl, guardianToken(deps.masterKey, f.workspaceId, f.request.id).token) : null;
  return {
    ...base,
    state: "pending",
    title: forStudent ? "Ask your parent or guardian" : `${f.business.name} asks for your agreement`,
    message: forStudent
      ? "Send this link to your parent or guardian, for example on WhatsApp. When they agree on it, we may follow up about admissions. Until then nobody contacts you."
      : "A student you look after asked to hear about admissions. Because they are under 18, we need your agreement first.",
    forStudent,
    link,
    share: link ? guardianShare(link, f.business.name) : null,
    receipt: null,
  };
}

export interface GuardianConfirmInput {
  guardianName?: string;
  relation?: string;
  agree?: string;
  /** Honeypot: a person leaves it empty. */
  website?: string;
}

class LostRace extends Error {}

/**
 * The guardian's confirmation (AC-R38.4). Every refusal returns to the page, which says why: an unknown link, an expired one
 * (marked expired, AC-R38.9), a closed one, or a form error from GUARDIAN_FORM_ERRORS. On success the redirect carries the new
 * receipt token so the confirmation can link to the guardian's receipt page.
 */
export async function confirmGuardian(deps: GuardianPageDeps, token: string, input: GuardianConfirmInput): Promise<{ location: string }> {
  const here = `/c/g/${encodeURIComponent(token)}`;
  const f = await requestFor(deps, token);
  if (!f) return { location: here };
  const err = (code: GuardianFormError) => ({ location: `${here}?error=${code}` });
  if ((input.website ?? "") !== "") return err("rejected");
  const at = now(f.business.ctx, deps.system);
  const status = effectiveStatus(f.request, at);
  if (status === "confirmed") return { location: here };
  if (!f.person || f.person.status !== "active" || !f.person.minor || !f.request.contact) return { location: here };
  if (status === "expired") {
    if (f.request.status === "pending") await deps.store.markExpired(f.workspaceId, f.request.id, actorOf(f.request), f.business.ctx);
    return { location: here };
  }
  const name = (input.guardianName ?? "").trim();
  if (name === "" || name.length > GUARDIAN_NAME_MAX) return err("name");
  if (!isRelation(input.relation)) return err("relation");
  if (input.agree !== "yes") return err("agree");

  const { request, business, person } = f;
  const contact = request.contact;
  if (!contact) return { location: here };
  const relation = input.relation;
  const receiptToken = newToken();
  try {
    await deps.tx.run(f.workspaceId, async () => {
      const receipt = await deps.recorderFor(business.signingKeyId).recordGuardianLink(
        {
          personId: request.personId,
          channel: channelOf(contact),
          noticeVersion: f.event?.event.noticeVersion || "guardian-v1",
          requestId: request.id,
          guardian: { name, relation },
          personal: { name: person.name, guardian_contact: contact.value },
        },
        business.ctx,
      );
      // Pending and not expired at this moment, or nothing is kept: a second confirmation or an expiry in between rolls back.
      const confirmation = { receiptId: receipt.id, guardianName: name, relation };
      if (!(await deps.store.markConfirmed(f.workspaceId, request.id, confirmation, actorOf(request), business.ctx))) throw new LostRace("not pending");
      await deps.issueReceiptToken(f.workspaceId, receipt.id, receiptToken.hash);
    });
  } catch (e) {
    if (e instanceof LostRace) return { location: here };
    throw e;
  }
  return { location: `${here}?receipt=${encodeURIComponent(receiptToken.token)}` };
}

// ---- Staff: the person page (AC-R12.9, AC-R38.3) ----

export interface GuardianSectionInput {
  minor: boolean;
  personStatus: "active" | "withdrawn" | "erased";
  request: GuardianRequest | null;
  /** The request's link token (guardianToken), when there is a request. */
  token: string | null;
  baseUrl: string;
  personId: string;
  at: Date;
}

export interface GuardianSectionView {
  status: GuardianStatus | null;
  /** The "Minor · guardian request" badge detail: pending, confirmed or expired (CR1-R46.2). */
  badgeDetail: string | null;
  line: string;
  /** The link to copy and hand over, while the request is pending. */
  link: string | null;
  /** The guardian's phone or email, for staff to hand the link over from their own app; null once erased. */
  contact: string | null;
  /** The form that makes a new request, when there is none or the last one expired. */
  form: { action: string; label: string; field: string } | null;
}

/** "Kavita Patel (parent)", or "Their guardian" when the name was erased or is unknown. */
function whoAgreed(r: GuardianRequest | null): string {
  const g = r?.guardian;
  if (!g) return "Their guardian";
  const relation = RELATION_LABELS[g.relation].toLowerCase();
  return g.name ? `${g.name} (${relation})` : `Their ${relation}`;
}

/** The person page's guardian card. Null for a person who is not marked as under 18. */
export function guardianSectionView(i: GuardianSectionInput): GuardianSectionView | null {
  if (!i.minor) return null;
  const status = i.request ? effectiveStatus(i.request, i.at) : null;
  const canAsk = i.personStatus === "active" && (status === null || status === "expired");
  const form = canAsk ? { action: `/api/people/${encodeURIComponent(i.personId)}/guardian`, label: status === "expired" ? "Make a new guardian link" : "Make a guardian link", field: "Guardian's phone or email" } : null;
  const contact = i.request?.contact ? i.request.contact.value : null;
  const line =
    status === null
      ? "Marked as under 18. No guardian has been asked yet: add their parent's or guardian's phone or email to make a link."
      : status === "pending"
        ? `Marked as under 18. A guardian link is waiting until ${formatWhen(new Date(i.request?.expiresAt ?? i.at))}. The App sends nothing: copy the link and hand it over from your own WhatsApp or mail app.`
        : status === "confirmed"
          ? `Marked as under 18. ${whoAgreed(i.request)} agreed on ${formatWhen(new Date(i.request?.confirmedAt ?? i.at))} to admissions follow-ups only. No revival or marketing is ever drafted.`
          : "Marked as under 18. The guardian link expired after 14 days without an answer, so nothing was recorded.";
  return {
    status,
    badgeDetail: status ? GUARDIAN_STATUS_WORDS[status] : null,
    line,
    link: status === "pending" && i.token ? guardianUrl(i.baseUrl, i.token) : null,
    contact,
    form,
  };
}

export interface GuardianCreateDeps {
  store: Pick<GuardianStore, "create">;
  ctx(workspaceId: string): Promise<WorkspaceContext>;
}

/** POST /api/people/[id]/guardian: staff make a request from the guardian's phone or email (AC-R12.9). */
export async function createGuardianAction(deps: GuardianCreateDeps, session: { workspaceId: string; memberId: string }, personId: string, raw: unknown): Promise<{ location: string }> {
  const page = `/people/${encodeURIComponent(personId)}`;
  const contact = parseGuardianContact(raw);
  const back = (code: GuardianCreateError) => ({ location: `${page}?guardian_error=${code}#guardian` });
  if (!contact) return back("contact");
  try {
    await deps.store.create(session.workspaceId, { personId, eventId: null, contact, actor: session.memberId }, await deps.ctx(session.workspaceId));
  } catch (e) {
    if (e instanceof GuardianRequestError) return back(e.code);
    throw e;
  }
  return { location: `${page}?guardian=created#guardian` };
}

export const guardianCreateErrorText = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(GUARDIAN_CREATE_ERRORS, code) ? GUARDIAN_CREATE_ERRORS[code as GuardianCreateError] : null;
