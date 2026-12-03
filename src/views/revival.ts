// View-model for /revival (task 23.5, AC-R10.3c, AC-R46.7, AC-R35.1; CR2-R10.3 budget refusals) and the Revive action.
// Pure: no I/O, no React. UNVERIFIED under Next.js. Candidates are stalled open Opportunities (detectStalled), scored live with the same score()
// the Scheduler uses, so the factors shown always add up to the score shown.
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { detectStalled, score, STALL_REASONS, wordCount, type Opportunity, type RevivalFactor, type RevivalEngine, type StallReason } from "../modules/revival/index.ts";
import { firstRefusal, REVIVE_REFUSALS, refusalOf, reviveChecks, saidNoOf, type ReviveDeal, type RevivePerson } from "../modules/revival/checks.ts";
import { resolveReason, type WhyNowChip } from "../modules/revival/why-now.ts";
import { numbersNotInSources } from "../platform/ai-gateway/draft-guard.ts";
import type { SourceItem } from "../platform/ai-gateway/index.ts";
import type { ConsentGate } from "../modules/consent/gate/index.ts";
import type { Channel } from "../modules/consent/types.ts";
import type { PageState } from "./imports.ts";
import { BUDGET_LIMITS, budgetRefusalWords, type BudgetLimit } from "../platform/ai-gateway/budget-contracts.ts";
import { resetAt } from "../platform/limits/index.ts";
import { safeTimeZone } from "./zoned-time.ts";

const DAY_MS = 86_400_000;

export const STALL_LABELS: Record<StallReason, string> = {
  went_quiet_after_price: "They went quiet after the price",
  waiting_for_budget: "They are waiting for budget",
  decision_maker_changed: "The person who decides changed",
  timing: "The timing was not right",
  chose_another_option: "They chose another option",
  our_follow_up_stopped: "Our follow-up stopped",
  question_unanswered: "Their question was not answered",
  unclear: "The reason is not clear",
};

export const FACTOR_LABELS: Record<RevivalFactor["name"], string> = {
  depth: "How much you talked",
  stage: "How far the deal got",
  who_went_quiet: "Who went quiet",
  stall_reason: "Why it stalled",
  time_since_last: "Time since the last contact",
  value_quoted: "Amount quoted",
};

export interface RevivalRowView {
  opportunityId: string;
  personId: string;
  name: string;
  score: number;
  /** The candidate in one plain sentence (AC-R46.7), such as "Went quiet after the price, 4 months ago, score 82." */
  summary: string;
  /** Plain-words reason; when the score is 0, the reason it was set to 0. */
  stallReason: string;
  /** A Simulator port read the stall reason, so it and the summary built on it show *Simulated* (CR1-R14.2). */
  simulated: boolean;
  zeroReason: string | null;
  factors: { label: string; points: number; max: number }[];
  /** Summary lines of the latest interactions: the Evidence behind the reading. */
  evidence: string[];
  lastContact: string;
  daysQuiet: number;
}

export interface RevivalPageView {
  state: PageState;
  sentence: string;
  rows: RevivalRowView[];
  action: { label: string; href: string } | null;
}

export interface RevivalData {
  opportunities: Opportunity[];
  /** Stored stall reason by Opportunity id (written by the daily job). */
  stallReasons: Record<string, string | null>;
  /** Opportunity ids whose stored stall reason a Simulator port read (opportunities.stall_reason_simulated, CR1-R14.1). */
  stallSimulated?: ReadonlySet<string>;
  names: Record<string, string>;
  /**
   * CR1-R37.3 (CR-S07): status and minor flag of each person with an open deal. When given, only active people who are not
   * marked as minors are revival candidates; the others are listed as protected (src/views/deal-autopsy.ts).
   */
  people?: Record<string, { status: "active" | "withdrawn" | "erased"; minor: boolean }>;
  ctx: WorkspaceContext & { stallWindowDays: number };
}

/** CR1-R37.3: a person the revival list may show. Unknown people are not shown. */
export const isRevivable = (p: { status: string; minor: boolean } | undefined): boolean => p !== undefined && p.status === "active" && !p.minor;

/** The stall reason as the start of a sentence about the person, for the summary line. */
export const STALL_PHRASES: Record<StallReason, string> = {
  went_quiet_after_price: "Went quiet after the price",
  waiting_for_budget: "Waiting for budget",
  decision_maker_changed: "The person who decides changed",
  timing: "The timing was not right",
  chose_another_option: "Chose another option",
  our_follow_up_stopped: "Our follow-up stopped",
  question_unanswered: "Their question was not answered",
  unclear: "Went quiet for a reason that is not clear",
};

/** "4 months ago" from days: whole days under 45, then months (30 days, rounded), then years from 365 days. */
export function quietFor(days: number): string {
  const d = Math.max(0, Math.floor(days));
  if (d < 45) return d === 1 ? "1 day ago" : `${d} days ago`;
  if (d < 365) {
    const m = Math.round(d / 30);
    return `${m} months ago`;
  }
  const y = Math.floor(d / 365);
  return y === 1 ? "1 year ago" : `${y} years ago`;
}

export const revivalSummary = (reason: StallReason, daysQuiet: number, scoreValue: number): string => `${STALL_PHRASES[reason]}, ${quietFor(daysQuiet)}, score ${scoreValue}.`;

const asReason = (v: string | null | undefined): StallReason => (STALL_REASONS as readonly string[]).includes(v ?? "") ? (v as StallReason) : "unclear";
const round1 = (n: number): number => Math.round(n * 10) / 10;

export function revivalSentence(n: number): string {
  return n === 0 ? "No stalled deals are worth reviving right now" : `${n} stalled ${n === 1 ? "deal is" : "deals are"} worth reviving`;
}

export function revivalRows(d: RevivalData, system?: () => Date): RevivalRowView[] {
  const at = now(d.ctx, system);
  const rows: RevivalRowView[] = [];
  for (const o of detectStalled(d.opportunities, d.ctx, d.ctx.stallWindowDays, system)) {
    if (d.people && !isRevivable(d.people[o.personId])) continue; // withdrawn, erased or a minor: protected (CR1-R37)
    const reason = asReason(d.stallReasons[o.id]);
    const s = score(o, reason, at);
    if (s.score <= 0) continue; // a zero score is not a candidate (AC-R10.3b)
    const daysQuiet = Math.max(0, Math.floor((at.getTime() - new Date(o.lastInteractionAt).getTime()) / DAY_MS));
    rows.push({
      opportunityId: o.id,
      personId: o.personId,
      name: d.names[o.personId] ?? "Someone in your people list",
      score: s.score,
      summary: revivalSummary(reason, daysQuiet, s.score),
      stallReason: STALL_LABELS[reason],
      simulated: d.stallSimulated?.has(o.id) === true,
      zeroReason: s.zeroReason,
      factors: s.factors.map((f) => ({ label: FACTOR_LABELS[f.name], points: round1(f.points), max: f.max })),
      evidence: o.recent.slice(0, 3).map((r) => r.text),
      lastContact: o.lastInteractionAt.slice(0, 10),
      daysQuiet,
    });
  }
  return rows.sort((a, b) => b.score - a.score || a.opportunityId.localeCompare(b.opportunityId));
}

export function revivalPageView(load: { ok: true; data: RevivalData } | { ok: false }, system?: () => Date): RevivalPageView {
  if (!load.ok) return { state: "error", sentence: "The revival list could not be loaded", rows: [], action: { label: "Try again", href: "/revival" } };
  const rows = revivalRows(load.data, system);
  if (rows.length === 0) return { state: "empty", sentence: revivalSentence(0), rows, action: { label: "See your pipeline", href: "/pipeline" } };
  return { state: "ready", sentence: revivalSentence(rows.length), rows, action: null };
}

// ---- The Revive action: creates a Draft for the Approval_Desk. Nothing is sent (AC-R10.4). ----

export const REVIVE_CHANNELS: readonly Channel[] = ["whatsapp", "email"];
export const MAX_REASON_CHARS = 500;

export interface ReviveForm {
  opportunityId?: unknown;
  channel?: unknown;
  /** "Selected reason (editable)". */
  reasonNow?: unknown;
  /** The why-now chip chosen (a radio value), CR1-R36.3. */
  chip?: unknown;
  /** The text the reason box held when the page was drawn, so a chip chosen without script still wins (resolveReason). */
  reasonDefault?: unknown;
}

/** A real email thread with the person: its source item id and subject, for "Email (re: the existing thread)". */
export interface ReviveThread {
  id: string;
  subject: string | null;
}

export interface ReviveDeps {
  engine: RevivalEngine;
  /** The Consent_Gate, for the basis check (the engine asks it again before drafting). */
  gate: Pick<ConsentGate, "allow">;
  /** The Opportunity as the Scheduler sees it, or null when it is not open in this Workspace. */
  loadOpportunity(workspaceId: string, id: string): Promise<Opportunity | null>;
  /** Stored stall reason of the Opportunity. */
  stallReason(workspaceId: string, id: string): Promise<string | null>;
  /**
   * CR1-R2: people.minor_flag, and interactions.clear_no of the person's newest inbound message (null when there is none or it
   * was not assessed). Null when the person is not in this Workspace.
   */
  personFacts(workspaceId: string, personId: string): Promise<{ minor: boolean; lastInboundClearNo: boolean | null; guardianConfirmed?: boolean } | null>;
  /**
   * AC-R10.5: ISO time of the newest Draft (not skipped or blocked) made for the person after the deal's last interaction, so a
   * deal revived in the last 90 days is refused.
   */
  lastRevivedAt(workspaceId: string, personId: string, since: string): Promise<string | null>;
  /**
   * CR1-R36.3: the person's why-now chips, built by the server from their own records (whyNowChips), so a chip id from the
   * form is looked up here and never trusted as text. Absent: no chips (the typed reason is used, with no fact evidence).
   */
  whyNow?(workspaceId: string, opportunity: Opportunity, at: Date): Promise<WhyNowChip[]>;
  /** CR1-R36.4: the person's newest real email thread, or null. Absent: no thread. */
  thread?(workspaceId: string, personId: string): Promise<ReviveThread | null>;
  ctx: WorkspaceContext & { stallWindowDays: number };
  /** System time, injectable for tests; the Clock adds the workspace offset. */
  system?: () => Date;
}

export interface ReviveResult {
  /** Where to send the browser. */
  location: string;
  /** Plain message, shown on the revival page when the Draft was not made. */
  error?: string;
}

export const REVIVE_ERRORS = {
  badForm: "Choose a channel and write why you are getting in touch now.",
  notFound: "That deal could not be found.",
  tooLong: `Keep the reason under ${MAX_REASON_CHARS} characters.`,
  unavailable: "Drafting is not available right now. Nothing was changed. Try again later.",
  refused: "A draft was not made. Nothing was changed.",
  // CR1-R36.4: the reason is user text, so a number in it must already be in the chosen chip's quote or the thread.
  reason_digits: "The reason has a number that is not in any of this person's sources. Remove it, or choose the chip that quotes it.",
  // CR2-R10.3: the AI budget refused the draft. The page adds the reset date (reviveErrorMessage); these are the words when the
  // workspace clock cannot be read.
  budget_daily: "No revival draft was made. Today's AI budget for this site is used up. Try again after it resets.",
  budget_plan_day: "No revival draft was made. Your plan's AI tokens for today are used up. Try again after they reset.",
  budget_plan_month: "No revival draft was made. Your plan's AI tokens for this month are used up. Try again after they reset.",
  // CR1-R2.4: the preflight reasons, word for word, so the page and the strip say the same thing.
  ...REVIVE_REFUSALS,
} as const;

export type ReviveErrorCode = keyof typeof REVIVE_ERRORS;

// ---- AI budget refusals (CR2-R10.3, W1-C3) ----

/** One fixed `?error=` code per budget limit. The limit travels as a code; the reset date is worked out on the page. */
export const BUDGET_ERROR_CODES = { daily: "budget_daily", plan_day: "budget_plan_day", plan_month: "budget_plan_month" } as const satisfies Record<BudgetLimit, ReviveErrorCode>;
export type BudgetErrorCode = (typeof BUDGET_ERROR_CODES)[BudgetLimit];
const BUDGET_OF_CODE = Object.fromEntries(BUDGET_LIMITS.map((l) => [BUDGET_ERROR_CODES[l], l])) as Record<BudgetErrorCode, BudgetLimit>;
export const budgetLimitOf = (code: string | undefined): BudgetLimit | null =>
  code !== undefined && Object.hasOwn(BUDGET_OF_CODE, code) ? BUDGET_OF_CODE[code as BudgetErrorCode] : null;

/** The opening of every budget refusal on the page: what did not happen. */
export const BUDGET_LEAD = "No revival draft was made.";
const zoneLabel = (tz: string): string => (tz === "UTC" ? " UTC" : tz === "Asia/Kolkata" ? " IST" : "");

/**
 * A reset written for the reader in the workspace's time zone, as the plan-limit notices write it (src/platform/limits
 * resetWhen): a day limit as "4 December at 05:30 IST", the month limit as "1 January". An unknown zone reads as UTC.
 */
export function resetOnWords(limit: BudgetLimit, resetsAt: Date, timeZone: string): string {
  const tz = safeTimeZone(timeZone);
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "long" }).format(resetsAt);
  if (limit === "plan_month") return day;
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(resetsAt);
  return `${day} at ${time}${zoneLabel(tz)}`;
}

/**
 * The page's sentence for a budget refusal: which limit ran out and when it resets, from the Clock's `at` (the page's own
 * now(ctx), never a time from the URL). The reset follows the budget store's rule: a day limit at the next 00:00 UTC, the
 * month limit at 00:00 UTC on the first of the next month (src/platform/limits resetAt).
 */
export function budgetRefusalMessage(limit: BudgetLimit, at: Date, timeZone: string): string {
  const resetsAt = resetAt(limit === "plan_month" ? "ai_tokens_month" : "ai_tokens_day", at);
  if (!resetsAt) return REVIVE_ERRORS[BUDGET_ERROR_CODES[limit]];
  return `${BUDGET_LEAD} ${budgetRefusalWords({ limit }, resetOnWords(limit, resetsAt, timeZone))}`;
}

/** The workspace clock the page reads a budget refusal's reset with. Absent: the fixed words without a date. */
export interface ReviveNoticeClock {
  at: Date;
  timeZone: string;
}

/** The page shows only text from the fixed table above (or a budget sentence built from a fixed code), never text taken from the URL. */
export function reviveErrorMessage(code: string | undefined, clock?: ReviveNoticeClock): string | null {
  const limit = budgetLimitOf(code);
  if (limit && clock) return budgetRefusalMessage(limit, clock.at, clock.timeZone);
  return code !== undefined && Object.hasOwn(REVIVE_ERRORS, code) ? REVIVE_ERRORS[code as ReviveErrorCode] : null;
}

const back = (code: ReviveErrorCode): ReviveResult => ({ location: `/revival?error=${code}`, error: REVIVE_ERRORS[code] });

/** The caller has already checked the session and the same-origin rule. */
export async function reviveAction(deps: ReviveDeps, form: ReviveForm): Promise<ReviveResult> {
  const id = typeof form.opportunityId === "string" ? form.opportunityId : "";
  const channel = REVIVE_CHANNELS.find((c) => c === form.channel);
  if (!id || !channel) return back("badForm");
  if (typeof form.reasonNow === "string" && form.reasonNow.trim().length > MAX_REASON_CHARS) return back("tooLong");
  const ws = deps.ctx.workspaceId;
  let result;
  try {
    const opportunity = await deps.loadOpportunity(ws, id);
    if (!opportunity) return back("notFound");
    const facts = await deps.personFacts(ws, opportunity.personId);
    if (!facts) return back("notFound");
    const at = now(deps.ctx, deps.system);
    // CR1-R36.3: the reason is the typed one, or the chosen chip's; the chip's quote is the fact evidence the draft may cite.
    const { reason: reasonNow, chip } = resolveReason(form, deps.whyNow ? await deps.whyNow(ws, opportunity, at) : []);
    if (!reasonNow || wordCount(reasonNow) === 0) return back("badForm");
    if (reasonNow.length > MAX_REASON_CHARS) return back("tooLong");
    const deal: ReviveDeal = { lastMessageClearNo: facts.lastInboundClearNo, stallReason: asReason(await deps.stallReason(ws, id)) };
    const lastRevivedAt = await deps.lastRevivedAt(ws, opportunity.personId, opportunity.lastInteractionAt);
    const basis = await deps.gate.allow({ personId: opportunity.personId, purpose: "follow_up", channel }, deps.ctx).catch(() => ({ allowed: false }));
    // A guardian agreed when their request was confirmed and the gate still allows the follow-up (a minor's only basis).
    const person: RevivePerson = { hasFollowUpBasis: basis.allowed, minor: facts.minor, guardianAgreed: facts.minor && facts.guardianConfirmed === true && basis.allowed, lastRevivedAt };
    // CR1-R2.4: the same checks as the preflight strip, refused with the first failing reason. Checks 5 and 6 run in the
    // AI_Gateway while the draft is written (the same injectionCheck and numbersNotInSources), before anything is stored.
    const failed = firstRefusal(reviveChecks(person, deal, { at }));
    if (failed) return back(refusalOf(failed) ?? "refused");
    // CR1-R2.2: the engine's own reading of "stalled" (open, quiet past the workspace's stall window, last reply not a no).
    if (detectStalled([opportunity], deps.ctx, deps.ctx.stallWindowDays, deps.system).length === 0) return back("not_stalled");
    const evidence: SourceItem[] = chip?.evidence ? [{ id: chip.evidence.sourceId, text: chip.evidence.quote }] : [];
    // CR1-R36.4: email goes on the existing thread when there is one.
    const thread = channel === "email" && deps.thread ? await deps.thread(ws, opportunity.personId) : null;
    // The reason is user text and never grounds a number: any number in it must already be in the evidence or the thread.
    const grounding = thread ? [...evidence, { id: `thread:${thread.id}`, text: thread.subject ?? "" }] : evidence;
    if (numbersNotInSources(reasonNow, grounding).length > 0) return back("reason_digits");
    result = await deps.engine.draftRevival(
      {
        opportunity,
        stallReason: deal.stallReason,
        channel,
        reasonNow,
        facts: evidence,
        threadId: thread?.id ?? null,
        threadSubject: thread?.subject ?? null,
        saidNo: saidNoOf(deal),
        isMinor: person.minor,
        lastRevivedAt,
      },
      deps.ctx,
    );
  } catch {
    return back("unavailable");
  }
  if (!result.ok) return back(result.budget ? BUDGET_ERROR_CODES[result.budget.limit] : "refused");
  return { location: "/approvals" };
}
