// The quick lead (CR-02 W2-C4; CR2-R20.1 to CR2-R20.3, CR2-P8): the form's words and fields, the POST action behind
// /api/people/new, and the result shown on /people/new. Pure: no I/O, no React. The drawer (components/quick-lead/**) and the
// page without script (app/people/new/page.tsx) render the same fields and post the same form.
//   * The action checks the form, calls createPersonManual (identity resolution decides: a new person, or a possible match
//     queued on /review), then, when asked and only for a person with no possible match, composeDraft with origin "manual" and
//     a fixed plain body with no numbers, which the user edits on the Approval desk.
//   * Every outcome is a 303 to /people/new with fixed codes (?done=added&person=&method=[&match=1][&draft=][&event=], or
//     ?error=<code>). The page maps them to the fixed words below; nothing typed travels in the address.
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { BlockReason, ComposeDraftInput, ComposeResult } from "../modules/drafts/contracts.ts";
import type { ManualConsentMethod, ManualPersonInput, ManualPersonResult } from "../modules/people/contracts.ts";
import { MANUAL_REFUSALS, NAME_MAX, NOTE_MAX, ORGANISATION_MAX, type ManualRefusal } from "../modules/people/manual.ts";
import { DEAL_VALUE_MAX_CHARS, parseRupees } from "../modules/pipeline/deal-value.ts";

export const QUICK_LEAD_ROUTE = "/api/people/new";
export const QUICK_LEAD_PAGE = "/people/new";
export const QUICK_LEAD_TITLE = "Add a person";
export const QUICK_LEAD_LEDE = "Name and one way to reach them is enough. Press Enter to save.";

/** The form's field names, shared by the drawer, the page and the route. */
export const QUICK_LEAD_FIELDS = {
  name: "name",
  phone: "phone",
  email: "email",
  organisation: "organisation",
  quote: "quote",
  note: "note",
  consent: "consent",
  draft: "draft",
  event: "event",
} as const;

export const QUICK_LEAD_LIMITS = { name: NAME_MAX, organisation: ORGANISATION_MAX, note: NOTE_MAX, quote: DEAL_VALUE_MAX_CHARS, phone: 32, email: 254 } as const;

export interface ConsentOption {
  value: ManualConsentMethod;
  label: string;
  hint: string;
}

/** The consent method radio group, the safe choice first (it records nothing). */
export const CONSENT_OPTIONS: readonly ConsentOption[] = [
  { value: "ask_via_qr", label: "Ask them to scan the booth QR", hint: "Nothing is recorded until they agree on the form on their own phone." },
  { value: "card_given", label: "They gave me their card for a follow-up", hint: "Lets you follow up about this conversation, and nothing wider." },
  { value: "staff_verbal", label: "They agreed out loud to event updates", hint: "Recorded with your name and the time. A follow-up still needs their card or the booth form." },
];
export const DEFAULT_CONSENT: ManualConsentMethod = "ask_via_qr";

export const FIELD_WORDS = {
  name: "Name",
  phone: "Phone",
  email: "Email",
  contactHint: "A phone number or an email address. One is enough.",
  organisation: "Organisation",
  quote: "Quote in ₹",
  quoteHint: "Optional. For example 4,85,000.",
  note: "Note",
  consent: "How did they agree to be contacted?",
  draft: "Draft a follow-up now",
  draftHint: "A short message waits on the Approval desk for you to edit and approve. Nothing is sent.",
  submit: "Add person",
  optional: "optional",
} as const;

/** The follow-up drafted with "Draft a follow-up now": plain words, no numbers, for the user to edit on the desk. */
export const FOLLOW_UP_BODY =
  "Hello, thank you for your time today. I am following up on our conversation, as promised. Please let me know a good time to talk, or reply here with any questions.";
export const FOLLOW_UP_SUBJECT = "Following up on our conversation";

// ─── Errors ───

export const QUICK_LEAD_ERRORS: Record<ManualRefusal | "unavailable" | "bad_form", string> = {
  name_missing: "Type their name. Nothing was saved.",
  name_long: `Keep the name under ${NAME_MAX} characters. Nothing was saved.`,
  contact_missing: "Add a phone number or an email address so you can reach them. Nothing was saved.",
  phone_invalid: "That phone number could not be read. Type it with the country code, for example +91 99999 01234. Nothing was saved.",
  email_invalid: "That email address could not be read. Check it and try again. Nothing was saved.",
  organisation_long: `Keep the organisation under ${ORGANISATION_MAX} characters. Nothing was saved.`,
  quote_invalid: "The quote could not be read. Type an amount in rupees, for example 4,85,000, up to ₹100 crore. Nothing was saved.",
  note_long: `Keep the note under ${NOTE_MAX} characters. Nothing was saved.`,
  method_invalid: "Choose how they agreed to be contacted. Nothing was saved.",
  no_member: "Only a member of this workspace can record how a person agreed. Sign in again. Nothing was saved.",
  bad_form: "The form could not be read. Nothing was saved. Try again.",
  unavailable: "The person could not be added right now. Nothing was saved. Try again later.",
};
export type QuickLeadErrorCode = keyof typeof QUICK_LEAD_ERRORS;

export const quickLeadErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(QUICK_LEAD_ERRORS, code) ? QUICK_LEAD_ERRORS[code as QuickLeadErrorCode] : null;

// ─── The action ───

export interface QuickLeadForm {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  organisation?: unknown;
  quote?: unknown;
  note?: unknown;
  consent?: unknown;
  draft?: unknown;
  event?: unknown;
}

export interface QuickLeadDeps {
  ctx: WorkspaceContext;
  memberId: string;
  /** createPersonManual with the member named (enteredBy). */
  create(input: ManualPersonInput, ctx: WorkspaceContext): Promise<ManualPersonResult>;
  /** composeDraft. */
  compose(input: ComposeDraftInput, ctx: WorkspaceContext): Promise<ComposeResult>;
  /** The event whose booth QR the result shows for ask_via_qr: the one named in the form if it is this workspace's, else today's. */
  boothEvent(named: string | null): Promise<string | null>;
  /** True for the refusal createPersonManual throws (ManualPersonRefused), with its code. */
  refusalCode(e: unknown): ManualRefusal | null;
  onError?(e: unknown): void;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? (v.length > max * 4 ? v.slice(0, max * 4) : v) : null);
const METHODS: readonly string[] = ["staff_verbal", "card_given", "ask_via_qr"];

/** The `?draft=` codes after "Draft a follow-up now". */
export type DraftCode = "composed" | "held" | "failed" | BlockReason;

export function quickLeadInput(form: QuickLeadForm): { ok: true; input: ManualPersonInput; draft: boolean; event: string | null } | { ok: false; code: QuickLeadErrorCode } {
  const consent = typeof form.consent === "string" ? form.consent : DEFAULT_CONSENT;
  if (!METHODS.includes(consent)) return { ok: false, code: "method_invalid" };
  const quote = parseRupees(text(form.quote, DEAL_VALUE_MAX_CHARS));
  if (!quote.ok) return { ok: false, code: "quote_invalid" };
  const input: ManualPersonInput = {
    name: text(form.name, NAME_MAX) ?? "",
    consentMethod: consent as ManualConsentMethod,
  };
  const phone = text(form.phone, QUICK_LEAD_LIMITS.phone);
  const email = text(form.email, QUICK_LEAD_LIMITS.email);
  const organisation = text(form.organisation, ORGANISATION_MAX);
  const note = text(form.note, NOTE_MAX);
  if (phone && phone.trim() !== "") input.phone = phone;
  if (email && email.trim() !== "") input.email = email;
  if (organisation && organisation.trim() !== "") input.organisation = organisation;
  if (note && note.trim() !== "") input.note = note;
  if (quote.minor !== null) input.quoteMinor = quote.minor;
  const event = typeof form.event === "string" && UUID.test(form.event) ? form.event.toLowerCase() : null;
  return { ok: true, input, draft: form.draft === "1" || form.draft === "on" || form.draft === "yes", event };
}

const at = (code: QuickLeadErrorCode): { location: string; error: QuickLeadErrorCode } => ({ location: `${QUICK_LEAD_PAGE}?error=${code}`, error: code });

/** The caller has already checked the session and the same-site rule. */
export async function quickLeadAction(deps: QuickLeadDeps, form: QuickLeadForm): Promise<{ location: string; error?: QuickLeadErrorCode; personId?: string }> {
  const parsed = quickLeadInput(form);
  if (!parsed.ok) return at(parsed.code);
  let made: ManualPersonResult;
  try {
    made = await deps.create(parsed.input, deps.ctx);
  } catch (e) {
    const code = deps.refusalCode(e);
    if (code && (MANUAL_REFUSALS as readonly string[]).includes(code)) return at(code);
    deps.onError?.(e);
    return at("unavailable");
  }
  const q = new URLSearchParams({ done: "added", person: made.personId, method: parsed.input.consentMethod });
  if (made.matched) q.set("match", "1");
  if (parsed.draft) q.set("draft", made.matched ? "held" : await draftFollowUp(deps, made.personId, parsed.input));
  if (parsed.input.consentMethod === "ask_via_qr" && !made.matched) {
    try {
      const ev = await deps.boothEvent(parsed.event);
      if (ev && UUID.test(ev)) q.set("event", ev);
    } catch (e) {
      deps.onError?.(e);
    }
  }
  return { location: `${QUICK_LEAD_PAGE}?${q.toString()}`, personId: made.personId };
}

async function draftFollowUp(deps: QuickLeadDeps, personId: string, input: ManualPersonInput): Promise<DraftCode> {
  const channel = input.phone ? "whatsapp" : "email";
  try {
    const r = await deps.compose(
      { personId, purpose: "follow_up", channel, origin: "manual", body: FOLLOW_UP_BODY, ...(channel === "email" ? { subject: FOLLOW_UP_SUBJECT } : {}), actor: deps.memberId },
      deps.ctx,
    );
    return r.ok ? "composed" : r.blocked.reason;
  } catch (e) {
    deps.onError?.(e);
    return "failed";
  }
}

// ─── The result on /people/new ───

export const DRAFT_WORDS: Record<DraftCode, string> = {
  composed: "A follow-up draft is waiting on the Approval desk. Edit it there before you approve it. Nothing was sent.",
  held: "No follow-up was drafted: this may be someone you already have, so a reviewer decides first.",
  failed: "The follow-up could not be drafted right now. The person was added. Open them and choose Draft message.",
  no_basis: "No follow-up was drafted: there is no basis for one yet. A follow-up needs their card, or their own agreement on the booth form.",
  withdrawn: "No follow-up was drafted: this person asked not to be contacted.",
  minor: "No follow-up was drafted: this person is marked as under 18, so only their guardian can agree.",
  no_channel: "No follow-up was drafted: there is no phone or email to draft it for.",
  clear_no: "No follow-up was drafted: they said no clearly the last time.",
  injection: "No follow-up was drafted: the text was held back by a safety check.",
  number_check: "No follow-up was drafted: a number in it could not be checked.",
  budget: "No follow-up was drafted: today's AI budget has run out. Try again tomorrow.",
};

const METHOD_WORDS: Record<ManualConsentMethod, string> = {
  card_given: "Their card was recorded as the basis for a follow-up about this conversation, by each way to reach them you typed.",
  staff_verbal: "Their spoken agreement to event updates was recorded, with your name and the time.",
  ask_via_qr: "Nothing was recorded yet. They agree, or not, on the booth form on their own phone.",
};

export interface QuickLeadQuery {
  done?: string;
  person?: string;
  method?: string;
  match?: string;
  draft?: string;
  event?: string;
}

export interface QuickLeadDoneView {
  personId: string;
  personHref: string;
  heading: string;
  lines: string[];
  /** A possible match: the link to /review. */
  review: { label: string; href: string } | null;
  draft: { text: string; href: string | null } | null;
  /** ask_via_qr: the booth QR of the event in the address, when the page could build it; else the link to open one. */
  qr: "show" | "open_event" | null;
  addAnother: { label: string; href: string };
}

/** The result for the query, or null when the address is not a result (the page then shows the empty form). */
export function quickLeadDoneView(q: QuickLeadQuery, personName: string | null): QuickLeadDoneView | null {
  if (q.done !== "added" || !q.person || !UUID.test(q.person)) return null;
  const personId = q.person.toLowerCase();
  const method = METHODS.includes(q.method ?? "") ? (q.method as ManualConsentMethod) : null;
  const matched = q.match === "1";
  const who = personName && personName.trim() !== "" ? personName : "The person";
  const lines: string[] = [];
  if (matched) lines.push("They may already be in your people, so they were added as a new person and a reviewer decides on Review whether they are the same. Until then no consent was recorded and no draft was made.");
  else if (method) lines.push(METHOD_WORDS[method]);
  const draftCode = q.draft && Object.hasOwn(DRAFT_WORDS, q.draft) ? (q.draft as DraftCode) : null;
  return {
    personId,
    personHref: `/people/${personId}`,
    heading: `${who} was added`,
    lines,
    review: matched ? { label: "Open Review", href: "/review" } : null,
    draft: draftCode ? { text: DRAFT_WORDS[draftCode], href: draftCode === "composed" ? "/approvals" : null } : null,
    qr: !matched && method === "ask_via_qr" ? (q.event && UUID.test(q.event) ? "show" : "open_event") : null,
    addAnother: { label: "Add another person", href: QUICK_LEAD_PAGE },
  };
}

export const QR_WORDS = {
  heading: "Show them the booth QR",
  label: "QR code of the booth form. They scan it with their phone camera and choose what they agree to.",
  openEvent: "No event is on today, so there is no booth QR to show here. Open an event and show its booth QR so they can agree themselves.",
  openEventLink: "Open your events",
} as const;

/** The event running on `today` (YYYY-MM-DD) whose booth QR a quick lead shows: the latest to start. Null when none is on. */
export function eventOnDay(events: readonly { id: string; startsOn: string | null; endsOn: string | null }[], today: string): string | null {
  const on = events.filter((e) => e.startsOn !== null && e.startsOn <= today && (e.endsOn ?? e.startsOn) >= today);
  on.sort((a, b) => (b.startsOn ?? "").localeCompare(a.startsOn ?? "") || a.id.localeCompare(b.id));
  return on[0]?.id ?? null;
}
