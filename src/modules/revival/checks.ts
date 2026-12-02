// Revive preflight (CR1-R2, CR1-R36.5, CR1-P2, AC-R10.1, AC-R10.5). Pure: the caller reads the facts and the Clock.
// reviveChecks gates reviveAction and feeds the preflight strip, so the two cannot disagree (CR1-R2.4). Every reason is a
// fixed sentence from the tables below, so a refusal can travel as a fixed `?error=<code>` and never as text from the URL.
import type { SourceItem } from "../../platform/ai-gateway/index.ts";
import { numbersNotInSources } from "../../platform/ai-gateway/draft-guard.ts";
import { injectionCheck } from "../../platform/injection-check/index.ts";
import { REVIVE_COOLDOWN_DAYS, revivalExclusion, type StallReason } from "./index.ts";

/** The checks in the order the strip shows them and the gate runs them. */
export const REVIVE_CHECK_IDS = ["basis", "minor", "clear_no", "cooldown", "injection", "digits"] as const;
export type ReviveCheckId = (typeof REVIVE_CHECK_IDS)[number];

export interface ReviveCheck {
  id: ReviveCheckId;
  ok: boolean;
  /** Plain words: why it passed, why it failed, or that it runs after drafting. */
  reason: string;
}

export interface RevivePerson {
  /** The Consent_Gate allows a follow_up Draft on the chosen channel. */
  hasFollowUpBasis: boolean;
  /** people.minor_flag. */
  minor: boolean;
  /**
   * For a minor: a guardian's receipt (method guardian_link) is live. It covers admissions follow-ups only, so a revival is
   * still refused (AC-R38.5); only the reason changes. Absent reads as false.
   */
  guardianAgreed?: boolean;
  /** ISO time of the newest revival Draft of the person, or null when there is none. */
  lastRevivedAt: string | null;
}

export interface ReviveDeal {
  /**
   * interactions.clear_no of the person's newest inbound message (migration 0018). Null when there is no inbound message or it
   * was never assessed: that reads as a clear no, so revival fails closed.
   */
  lastMessageClearNo: boolean | null;
  stallReason: StallReason;
}

/** The written draft and the sources it was written from (the same list the AI_Gateway was given). */
export interface ReviveDraftText {
  body: string;
  sources: SourceItem[];
}

/** Why a revive is refused. The keys are the `?error=` codes of /revival. */
export const REVIVE_REFUSALS = {
  no_basis: "There is no valid basis to follow up with this person on this channel.",
  minor: "This person is marked as under 18. A guardian's consent is needed first.",
  minor_guardian: "This person is marked as under 18. Their guardian agreed to admissions follow-ups only, so no revival can be drafted.",
  clear_no: "Their last message was a clear no.",
  clear_no_unchecked: "No reply from them has been checked for a clear no, so it counts as one.",
  chose_another_option: "They chose another option.",
  cooldown: `A revival was drafted for this person in the last ${REVIVE_COOLDOWN_DAYS} days.`,
  not_stalled: "This deal is not stalled.",
  injection: "A source looks like it holds instructions for the AI, so it was held back.",
  digits: "The draft has a number that is not in any source.",
} as const;
export type ReviveRefusal = keyof typeof REVIVE_REFUSALS;

/** Why each check passed. Checks 5 and 6 read PENDING until a draft exists. */
export const REVIVE_PASSES: Record<ReviveCheckId, string> = {
  basis: "A valid follow-up basis is on record.",
  minor: "This person is not marked as under 18.",
  clear_no: "Their last reply was not a clear no.",
  cooldown: `No revival was drafted in the last ${REVIVE_COOLDOWN_DAYS} days.`,
  injection: "No source holds instructions for the AI.",
  digits: "Every number in the draft is in a source.",
};
export const REVIVE_CHECK_PENDING = "Runs after the draft is written";

/** AC-R10.1, AC-R10.5: a clear no, an unassessed last reply, or the stall reason `chose_another_option`. */
export function clearNoRefusal(deal: ReviveDeal): ReviveRefusal | null {
  if (deal.lastMessageClearNo === true) return "clear_no";
  if (deal.lastMessageClearNo !== false) return "clear_no_unchecked";
  if (deal.stallReason === "chose_another_option") return "chose_another_option";
  return null;
}

/** The `saidNo` fact the Revival_Engine reads, derived from the same rule as the clear_no check. */
export const saidNoOf = (deal: ReviveDeal): boolean => clearNoRefusal(deal) !== null;

const pass = (id: ReviveCheckId): ReviveCheck => ({ id, ok: true, reason: REVIVE_PASSES[id] });
const fail = (id: ReviveCheckId, why: ReviveRefusal): ReviveCheck => ({ id, ok: false, reason: REVIVE_REFUSALS[why] });
const pending = (id: ReviveCheckId): ReviveCheck => ({ id, ok: true, reason: REVIVE_CHECK_PENDING });

/**
 * The six preflight checks, in order: basis, minor, clear no, 90-day cooldown, prompt-injection scan, digits in sources.
 * The last two need the written draft; without one they pass with REVIVE_CHECK_PENDING. The cooldown uses revivalExclusion,
 * the one place the 90-day rule lives (an unreadable time fails closed; exactly 90 days is allowed).
 */
export function reviveChecks(person: RevivePerson, deal: ReviveDeal, opts: { at: Date; draft?: ReviveDraftText | null }): ReviveCheck[] {
  const clearNo = clearNoRefusal(deal);
  const cooledDown = revivalExclusion({ saidNo: false, isMinor: false, lastRevivedAt: person.lastRevivedAt }, opts.at) === null;
  const draft = opts.draft ?? null;
  return [
    person.hasFollowUpBasis ? pass("basis") : fail("basis", "no_basis"),
    // Always refused for a minor while OWNER DECISION 5 is open (AC-R38.5, CR1-R2.3): a guardian's receipt covers admissions
    // follow-ups only, so it changes the reason, not the answer.
    person.minor ? fail("minor", person.guardianAgreed === true ? "minor_guardian" : "minor") : pass("minor"),
    clearNo ? fail("clear_no", clearNo) : pass("clear_no"),
    cooledDown ? pass("cooldown") : fail("cooldown", "cooldown"),
    !draft ? pending("injection") : draft.sources.every((s) => injectionCheck(s.text) === "pass") ? pass("injection") : fail("injection", "injection"),
    !draft ? pending("digits") : numbersNotInSources(draft.body, draft.sources).length === 0 ? pass("digits") : fail("digits", "digits"),
  ];
}

/**
 * The refusal a revive gets: the first failing check in the strip's order, except that a failing minor check comes first. For a
 * minor the Consent_Gate also fails the basis check (AC-R38.7), and "marked as under 18" is the precise reason (CR1-R2.3).
 */
export function firstRefusal<T extends Pick<ReviveCheck, "id" | "ok">>(checks: readonly T[]): T | undefined {
  return checks.find((c) => c.id === "minor" && !c.ok) ?? checks.find((c) => !c.ok);
}

/** The fixed code of a failing check's reason, for the redirect. Null for a passing check or a reason not in REVIVE_REFUSALS. */
export function refusalOf(check: ReviveCheck): ReviveRefusal | null {
  if (check.ok) return null;
  return (Object.keys(REVIVE_REFUSALS) as ReviveRefusal[]).find((k) => REVIVE_REFUSALS[k] === check.reason) ?? null;
}
