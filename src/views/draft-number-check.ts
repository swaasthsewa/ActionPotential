// The Approval desk's live number check (CR-01 task 29.1; CR1-R38.2, AC-R10.6b; page spec D4 "Draft textarea"). Pure: no
// I/O, no React. While a draft is edited, the desk posts the text to POST /api/drafts/check, which runs the draft guard's
// number rule (numbersNotInSources, through checkNumbers in the DraftService) against the sources stored with that draft, the
// same list the AI_Gateway was given when it wrote it. The answer lists the numbers no source holds. Nothing is written. The
// DraftService applies the same rule on Approve and on Save, so a browser without script cannot get around it.
import { checkNumbers, textAfterEdit, type Draft, type NumberCheck } from "../modules/drafts/index.ts";
import type { OwnNumbers } from "../platform/ai-gateway/draft-guard.ts";

/** The browser waits this long after the last key before it asks (CR1-R38.2 "debounced"). */
import { CHECK_DEBOUNCE_MS, CHECK_ERRORS, type CheckTone } from "./draft-number-check-client.ts";
export { CHECK_DEBOUNCE_MS, CHECK_ERRORS, type CheckTone };
/** Checks per signed-in session per minute. */
export const CHECK_LIMIT_PER_MINUTE = 60;
/** The longest text checked: the desk's MAX_BODY_CHARS (src/views/approvals.ts; a unit test keeps the two equal). */
export const MAX_CHECK_CHARS = 5000;
/** The largest request body the route reads: the longest draft text, JSON-escaped, and the id. */
export const MAX_CHECK_BYTES = 64 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CheckRequest {
  draftId: string;
  body: string;
}

/** `{ draftId, body }` from the parsed JSON, or null when it is not that shape or too long. */
export function parseCheckRequest(v: unknown): CheckRequest | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.draftId !== "string" || !UUID.test(o.draftId)) return null;
  if (typeof o.body !== "string" || o.body.length > MAX_CHECK_CHARS) return null;
  return { draftId: o.draftId, body: o.body };
}


/** The words under the textarea (and beside a disabled Approve). The numbers come from the user's own text, shown as text. */
export function numberCheckMessage(r: Pick<NumberCheck, "ok" | "matched" | "missing">): { tone: CheckTone; message: string } {
  if (!r.ok) return { tone: "coral", message: `Blocked: these numbers are not in any source: ${r.missing.join(", ")}. Remove them or confirm them from a source.` };
  if (r.matched.length === 0) return { tone: "leaf", message: "This message states no numbers, so there is nothing to check." };
  return { tone: "leaf", message: `Every number matches a source quote (${r.matched.join(", ")}).` };
}

export interface NumberCheckView extends NumberCheck {
  tone: CheckTone;
  message: string;
}

/** The check of a draft's editable text against its stored sources and the business's own identifiers (CR2-R9.3), with its words. */
export function numberCheckView(draft: Pick<Draft, "body" | "sources">, text: string, own?: OwnNumbers): NumberCheckView {
  const r = checkNumbers(textAfterEdit(draft, text), draft.sources, own);
  return { ...r, ...numberCheckMessage(r) };
}

export interface DraftCheckDeps {
  workspaceId: string;
  loadDraft(workspaceId: string, id: string): Promise<Draft | null>;
  /** CR2-R9.3: the workspace's Own_Identifiers (src/ops/contracts.ts); a failed read counts as none. */
  ownIdentifiers?: (workspaceId: string) => Promise<OwnNumbers>;
}

export type DraftCheckAnswer =
  | { status: 200; body: { ok: boolean; missing: string[]; matched: string[]; message: string } }
  | { status: 400 | 404; body: { ok: false; error: "bad_request" | "not_found"; message: string } };


/** The route's work after the same-site, session and rate checks. Reads one draft of the session's workspace; writes nothing. */
export async function draftCheckAction(deps: DraftCheckDeps, json: unknown): Promise<DraftCheckAnswer> {
  const req = parseCheckRequest(json);
  if (!req) return { status: 400, body: { ok: false, error: "bad_request", message: CHECK_ERRORS.bad_request } };
  const draft = await deps.loadDraft(deps.workspaceId, req.draftId);
  if (!draft) return { status: 404, body: { ok: false, error: "not_found", message: CHECK_ERRORS.not_found } };
  const own = deps.ownIdentifiers ? await deps.ownIdentifiers(deps.workspaceId).catch(() => undefined) : undefined;
  const v = numberCheckView(draft, req.body, own);
  return { status: 200, body: { ok: v.ok, missing: v.missing, matched: v.matched, message: v.message } };
}
