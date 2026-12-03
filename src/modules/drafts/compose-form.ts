// The manual composer's two server actions (CR-02 W2-B4; CR2-R19.1). Pure over their deps: the routes do the same-site and
// session checks, then pass the form or the JSON in.
//   composeAction: POST /api/drafts/compose. Checks the form, loads the person's own sources on the server (never from the
//     browser), and calls composeDraft with origin "manual" and the signed-in member as the actor. It answers with a 303
//     location: the desk (or the person page it came from) with `?done=composed`, or back with a fixed `?error=compose_<code>`.
//     A refusal stores nothing (CR2-P2); nothing is ever sent.
//   composeCheckAction: the composer's branch of POST /api/drafts/check (JSON `{ personId, body, subject? }`). Runs the draft
//     guard's number rule on the text against the person's own sources and the Own_Identifiers, the same rule composeDraft
//     applies on Save. Reads only.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { SourceItem } from "../../platform/ai-gateway/index.ts";
import type { OwnNumbers } from "../../platform/ai-gateway/draft-guard.ts";
import type { Channel, ConsentPurpose } from "../consent/types.ts";
import { CHANNELS, PURPOSES, checkNumbers } from "./index.ts";
import { BLOCK_MESSAGES, noChannelMessage } from "./compose.ts";
import type { BlockReason, ComposeDraftInput, ComposeResult } from "./contracts.ts";
import { numberCheckMessage, type DraftCheckAnswer } from "../../views/draft-number-check.ts";
import { CHECK_ERRORS } from "../../views/draft-number-check-client.ts";

/** Where the composer's form posts. */
export const COMPOSE_ROUTE = "/api/drafts/compose";
/** The desk's own composer page (`?person=<id>`), until the person page mounts the composer (ZC, W2-C5). */
export const COMPOSER_PAGE = "/approvals/compose";
/** The Approval desk. */
export const DESK = "/approvals";
/** The longest message and subject, as on the desk (MAX_BODY_CHARS and MAX_SUBJECT_CHARS in src/views/approvals.ts). */
export const MAX_COMPOSE_BODY = 5000;
export const MAX_COMPOSE_SUBJECT = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSON_PAGE = /^\/people\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `?error=` codes of the composer. The page shows only these words, never text taken from the URL. */
export const COMPOSE_ERRORS = {
  compose_bad_form: "Choose what the message is for and the channel, then write the message.",
  compose_empty: "The message needs some text.",
  compose_too_long: `Keep the message under ${MAX_COMPOSE_BODY} characters.`,
  compose_subject_too_long: `Keep the subject under ${MAX_COMPOSE_SUBJECT} characters.`,
  compose_not_found: "That person could not be found in this workspace.",
  compose_unavailable: "The draft could not be saved right now. Nothing was changed. Try again later.",
  compose_no_basis: BLOCK_MESSAGES.no_basis,
  compose_withdrawn: BLOCK_MESSAGES.withdrawn,
  compose_minor: BLOCK_MESSAGES.minor,
  compose_clear_no: BLOCK_MESSAGES.clear_no,
  compose_injection: BLOCK_MESSAGES.injection,
  compose_number_check: BLOCK_MESSAGES.number_check,
  compose_budget: BLOCK_MESSAGES.budget,
  compose_no_channel_whatsapp: noChannelMessage("whatsapp"),
  compose_no_channel_email: noChannelMessage("email"),
} as const;
export type ComposeErrorCode = keyof typeof COMPOSE_ERRORS;

/** The `?done=` codes of the composer. */
export const COMPOSE_NOTICES = {
  composed: "Draft saved. It is waiting on the Approval desk for you to check and approve. Nothing was sent.",
} as const;
export type ComposeNoticeCode = keyof typeof COMPOSE_NOTICES;

export const composeErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(COMPOSE_ERRORS, code) ? COMPOSE_ERRORS[code as ComposeErrorCode] : null;
export const composeNoticeMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(COMPOSE_NOTICES, code) ? COMPOSE_NOTICES[code as ComposeNoticeCode] : null;

/** The `?error=` code of a composeDraft refusal. */
export function blockedCode(reason: BlockReason, channel: Channel): ComposeErrorCode {
  return reason === "no_channel" ? (channel === "whatsapp" ? "compose_no_channel_whatsapp" : "compose_no_channel_email") : `compose_${reason}`;
}

/**
 * Where the composer came from, as a path the redirect may use: the desk, the desk's composer page, or a person page. Anything
 * else (another site, a path with a query or a fragment) reads as the desk, so the form cannot send the browser elsewhere.
 */
export function safeComposeBack(v: unknown): string {
  if (typeof v !== "string") return DESK;
  if (v === DESK || v === COMPOSER_PAGE || PERSON_PAGE.test(v)) return v.toLowerCase();
  return DESK;
}

/** The 303 location after a Save: the composer page goes on to the desk, where the new draft waits; a person page stays. */
export function composeLocation(back: string, personId: string | null, result: { done: ComposeNoticeCode } | { error: ComposeErrorCode }): string {
  if ("done" in result) return `${back === COMPOSER_PAGE ? DESK : back}?done=${result.done}`;
  if (back === COMPOSER_PAGE) return personId ? `${COMPOSER_PAGE}?person=${encodeURIComponent(personId)}&error=${result.error}` : `${DESK}?error=${result.error}`;
  return `${back}?error=${result.error}`;
}

export interface ComposeForm {
  personId?: unknown;
  purpose?: unknown;
  channel?: unknown;
  subject?: unknown;
  body?: unknown;
  back?: unknown;
}

export interface ComposeFormInput {
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  /** Email only: trimmed, absent when empty. */
  subject?: string;
  body: string;
}

/** Checks the composer's form. A WhatsApp draft has no subject. */
export function parseComposeForm(f: ComposeForm): { ok: true; input: ComposeFormInput } | { ok: false; code: ComposeErrorCode } {
  const personId = typeof f.personId === "string" ? f.personId.trim().toLowerCase() : "";
  if (!UUID.test(personId)) return { ok: false, code: "compose_bad_form" };
  if (!(PURPOSES as readonly unknown[]).includes(f.purpose)) return { ok: false, code: "compose_bad_form" };
  if (!(CHANNELS as readonly unknown[]).includes(f.channel)) return { ok: false, code: "compose_bad_form" };
  const purpose = f.purpose as ConsentPurpose;
  const channel = f.channel as Channel;
  const body = typeof f.body === "string" ? f.body.trim() : "";
  if (body === "") return { ok: false, code: "compose_empty" };
  if (body.length > MAX_COMPOSE_BODY) return { ok: false, code: "compose_too_long" };
  const subject = channel === "email" && typeof f.subject === "string" ? f.subject.trim() : "";
  if (subject.length > MAX_COMPOSE_SUBJECT) return { ok: false, code: "compose_subject_too_long" };
  return { ok: true, input: { personId, purpose, channel, body, ...(subject ? { subject } : {}) } };
}

export interface ComposeActionDeps {
  /** composeDraft (src/modules/drafts/contracts.ts). */
  compose(input: ComposeDraftInput, ctx: WorkspaceContext): Promise<ComposeResult>;
  ctx: WorkspaceContext;
  /** The signed-in member: the actor of the draft's create audit row. */
  memberId: string;
  /** The person's own sources (loadComposeProfile), or null when the person is not in the workspace. */
  sources(personId: string): Promise<SourceItem[] | null>;
}

export interface ComposeActionResult {
  location: string;
  /** The new draft's id after a Save. */
  draftId?: string;
  error?: ComposeErrorCode;
  /** With compose_unavailable: what failed, for the route's log (never shown). */
  cause?: unknown;
}

/** POST /api/drafts/compose after the same-site and session checks. */
export async function composeAction(deps: ComposeActionDeps, form: ComposeForm): Promise<ComposeActionResult> {
  const back = safeComposeBack(form.back);
  const fail = (code: ComposeErrorCode, personId: string | null): ComposeActionResult => ({ location: composeLocation(back, personId, { error: code }), error: code });
  const parsed = parseComposeForm(form);
  const formPerson = typeof form.personId === "string" && UUID.test(form.personId.trim()) ? form.personId.trim().toLowerCase() : null;
  if (!parsed.ok) return fail(parsed.code, formPerson);
  const { personId, purpose, channel, subject, body } = parsed.input;
  try {
    const sources = await deps.sources(personId);
    if (sources === null) return fail("compose_not_found", null);
    const r = await deps.compose(
      { personId, purpose, channel, body, ...(subject ? { subject } : {}), origin: "manual", sources, simulated: false, actor: deps.memberId },
      deps.ctx,
    );
    if (!r.ok) return fail(blockedCode(r.blocked.reason, channel), personId);
    return { location: composeLocation(back, personId, { done: "composed" }), draftId: r.draft.id };
  } catch (e) {
    return { ...fail("compose_unavailable", personId), cause: e };
  }
}

// ---- The live number check for a draft not saved yet ----

export interface ComposeCheckRequest {
  personId: string;
  body: string;
  subject: string;
}

/** True when the check's JSON names a person (the composer) rather than a stored draft (the desk's edit box). */
export function isComposeCheck(v: unknown): boolean {
  return typeof v === "object" && v !== null && !Array.isArray(v) && "personId" in v;
}

/** `{ personId, body, subject? }`, or null when it is not that shape or too long. */
export function parseComposeCheck(v: unknown): ComposeCheckRequest | null {
  if (!isComposeCheck(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.personId !== "string" || !UUID.test(o.personId)) return null;
  if (typeof o.body !== "string" || o.body.length > MAX_COMPOSE_BODY) return null;
  if (o.subject !== undefined && (typeof o.subject !== "string" || o.subject.length > MAX_COMPOSE_SUBJECT)) return null;
  return { personId: o.personId.toLowerCase(), body: o.body, subject: typeof o.subject === "string" ? o.subject : "" };
}

export const PERSON_NOT_FOUND = "That person could not be found.";

export interface ComposeCheckDeps {
  workspaceId: string;
  /** The person's own sources, or null when the person is not in the workspace. */
  sources(workspaceId: string, personId: string): Promise<SourceItem[] | null>;
  /** CR2-R9.3: the workspace's Own_Identifiers; a failed read counts as none. */
  ownIdentifiers?: (workspaceId: string) => Promise<OwnNumbers>;
}

/** The composer's live check: the subject and text, as composeDraft checks them on Save. Writes nothing. */
export async function composeCheckAction(deps: ComposeCheckDeps, json: unknown): Promise<DraftCheckAnswer> {
  const req = parseComposeCheck(json);
  if (!req) return { status: 400, body: { ok: false, error: "bad_request", message: CHECK_ERRORS.bad_request } };
  const sources = await deps.sources(deps.workspaceId, req.personId);
  if (sources === null) return { status: 404, body: { ok: false, error: "not_found", message: PERSON_NOT_FOUND } };
  const own = deps.ownIdentifiers ? await deps.ownIdentifiers(deps.workspaceId).catch(() => undefined) : undefined;
  const subject = req.subject.trim();
  const r = checkNumbers(subject ? `${subject}\n${req.body}` : req.body, sources, own);
  const words = numberCheckMessage(r);
  return { status: 200, body: { ok: r.ok, missing: r.missing, matched: r.matched, message: words.message } };
}
