// The Outcome action behind POST /api/drafts/[id]/outcome (CR1-R32.3). Pure: the route passes the store call in.
// The browser goes back to the Approval Desk with `?outcome=<kind>&draft=<id>`, or with `?error=<code>` whose text comes from
// the fixed table below: a refusal travels as a code, never as text from the URL.
import { isOutcome, OUTCOME_NOTICES, OUTCOME_REFUSALS, type Outcome, type OutcomeFields } from "../modules/outcomes/index.ts";
import type { OutcomeResult } from "../modules/outcomes/pg-store.ts";

export const OUTCOME_ERRORS = {
  ...OUTCOME_REFUSALS,
  unavailable: "The outcome could not be recorded right now. Nothing was changed. Try again later.",
} as const;
export type OutcomeErrorCode = keyof typeof OUTCOME_ERRORS;

/** The page shows only text from the fixed table above, never text taken from the URL. */
export const outcomeErrorMessage = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(OUTCOME_ERRORS, code) ? OUTCOME_ERRORS[code as OutcomeErrorCode] : null;

/** What changed, in plain words, for `?outcome=<kind>`; null for a missing or unknown kind. */
export const outcomeNoticeMessage = (kind: string | undefined): string | null => (isOutcome(kind) ? OUTCOME_NOTICES[kind] : null);

export const OUTCOME_BACK = "/approvals";

export interface OutcomeForm extends OutcomeFields {
  outcome?: unknown;
}

export interface OutcomeActionDeps {
  /** recordOutcome on the signed-in member's workspace transaction. */
  record(draftId: string, outcome: Outcome, input: OutcomeFields): Promise<OutcomeResult>;
}

export interface OutcomeActionResult {
  location: string;
  error?: string;
}

const fail = (code: OutcomeErrorCode): OutcomeActionResult => ({ location: `${OUTCOME_BACK}?error=${code}`, error: OUTCOME_ERRORS[code] });

/** The caller has already checked the same-site rule and the session. */
export async function outcomeAction(deps: OutcomeActionDeps, draftId: string, form: OutcomeForm): Promise<OutcomeActionResult> {
  if (!isOutcome(form.outcome)) return fail("bad_outcome");
  const outcome = form.outcome;
  let r: OutcomeResult;
  try {
    r = await deps.record(draftId, outcome, { note: form.note, value: form.value, reason: form.reason });
  } catch {
    return fail("unavailable");
  }
  if (!r.ok) return fail(r.code);
  return { location: `${OUTCOME_BACK}?outcome=${r.outcome}&draft=${encodeURIComponent(r.draftId)}` };
}
