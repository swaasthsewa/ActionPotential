// Revival_Engine (AC-R10.1, AC-R10.2, AC-R10.3a, AC-R10.3b, AC-R10.4, AC-R10.5, AC-R10.6a, AC-R10.6b, AC-R10.6c).
// detectStalled and score are pure. stallReason and draftRevival call the AI_Gateway (purposes `stall_reason` and
// `revival_draft`), and draftRevival creates the Draft through the DraftService, which asks the Consent_Gate and adds the
// stop line after the body. Nothing is sent. The daily job, the candidate list and the stores that supply Opportunities
// and facts are not built yet, so nothing calls this module outside tests.
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { GatewayError, runWithOrigin, type Gateway, type SourceItem } from "../../platform/ai-gateway/index.ts";
import { isBudgetRefusal, type BudgetRefusal } from "../../platform/ai-gateway/budget-contracts.ts";
import type { ConsentGate } from "../consent/gate/index.ts";
import type { Channel } from "../consent/types.ts";
import type { Draft, DraftWriter, PersonDirectory } from "../drafts/index.ts";
import { createComposer } from "../drafts/compose.ts";
import { ownIdentifiers } from "../../ops/contracts.ts";

export const STALL_REASONS = [
  "went_quiet_after_price",
  "waiting_for_budget",
  "decision_maker_changed",
  "timing",
  "chose_another_option",
  "our_follow_up_stopped",
  "question_unanswered",
  "unclear",
] as const;
export type StallReason = (typeof STALL_REASONS)[number];
export type Confidence = "low" | "medium" | "high";

/** Pipeline stages in the order a deal moves through them. */
export const STAGES = ["new", "contacted", "quoted", "negotiating"] as const;
export type Stage = (typeof STAGES)[number];

export const DEFAULT_STALL_WINDOW_DAYS = 45;
export const MAX_REVIVAL_WORDS = 70;
export const REVIVE_COOLDOWN_DAYS = 90;
const DAY_MS = 86_400_000;

export type RevivalExclusion = "said_no" | "minor" | "cooldown";

/**
 * AC-R10.5: why a Person may not be revived, or null. The one place the rule lives, used by the next-action rule and
 * by draftRevival. An unreadable `lastRevivedAt` fails closed; exactly 90 days is allowed.
 */
export function revivalExclusion(f: { saidNo: boolean; isMinor: boolean; lastRevivedAt: string | null }, at: Date): RevivalExclusion | null {
  if (f.saidNo) return "said_no";
  if (f.isMinor) return "minor";
  if (f.lastRevivedAt !== null) {
    const last = new Date(f.lastRevivedAt).getTime();
    if (Number.isNaN(last) || at.getTime() - last < REVIVE_COOLDOWN_DAYS * DAY_MS) return "cooldown";
  }
  return null;
}

export interface Opportunity {
  id: string;
  personId: string;
  status: "open" | "won" | "lost";
  stage: Stage;
  /** ISO time of the last message or meeting. */
  lastInteractionAt: string;
  lastMessageFrom: "us" | "them";
  /** The last message was a clear no (AC-R10.1). */
  lastMessageClearNo: boolean;
  messageCount: number;
  meetingCount: number;
  /** Amount quoted, in rupees. Null when none was quoted. */
  valueQuoted: number | null;
  /** Summary lines of the last interactions, each with a source id, for the `stall_reason` purpose. */
  recent: SourceItem[];
}

const t = (iso: string): number => new Date(iso).getTime();

/** AC-R10.1: open Opportunities quiet for longer than the stall window whose last message was not a clear no. An unreadable date is not stalled. */
export function detectStalled(opps: Opportunity[], ctx: WorkspaceContext, windowDays: number = DEFAULT_STALL_WINDOW_DAYS, system?: () => Date): Opportunity[] {
  const at = now(ctx, system).getTime();
  return opps.filter((o) => {
    if (o.status !== "open" || o.lastMessageClearNo) return false;
    const last = t(o.lastInteractionAt);
    return !Number.isNaN(last) && at - last > windowDays * DAY_MS;
  });
}

export interface StallReading {
  reason: StallReason;
  /** A Simulator text port gave the reason (CR1-R14.1). False for `unclear`, which no model stated. */
  simulated: boolean;
  /** The quoting Evidence. Null for `unclear`. */
  evidence: { quote: string; sourceId: string } | null;
  confidence: Confidence;
}

interface StallOutput {
  reason: string;
  quote: string;
  sourceId: string;
  confidence: Confidence;
}

/** AC-R10.2. A refused or unusable model answer reads as `unclear`, never as a guess. */
export async function stallReason(gateway: Gateway, opp: Opportunity, ctx: WorkspaceContext): Promise<StallReading> {
  const unclear: StallReading = { reason: "unclear", evidence: null, confidence: "low", simulated: false };
  let out: StallOutput;
  let simulated: boolean;
  try {
    ({ output: out, simulated } = await runWithOrigin<StallOutput>(gateway, "stall_reason", { sources: opp.recent }, ctx));
  } catch (e) {
    if (e instanceof GatewayError) return unclear;
    throw e;
  }
  if (!out || !(STALL_REASONS as readonly string[]).includes(out.reason) || out.reason === "unclear") return unclear;
  // AC-R10.2: a stated reason needs its quoting Evidence. The schema accepts empty strings, so check here.
  if (typeof out.quote !== "string" || !out.quote.trim() || typeof out.sourceId !== "string" || !out.sourceId.trim()) return unclear;
  return { reason: out.reason as StallReason, evidence: { quote: out.quote, sourceId: out.sourceId }, confidence: out.confidence, simulated };
}

export interface RevivalFactor {
  name: "depth" | "stage" | "who_went_quiet" | "stall_reason" | "time_since_last" | "value_quoted";
  points: number;
  max: number;
}

export interface RevivalScore {
  /** Whole number, 0 to 100. */
  score: number;
  factors: RevivalFactor[];
  /** Set when the score was forced to 0 (AC-R10.3b). */
  zeroReason: string | null;
}

const REASON_POINTS: Record<StallReason, number> = {
  waiting_for_budget: 20,
  timing: 20,
  our_follow_up_stopped: 20,
  question_unanswered: 20,
  went_quiet_after_price: 10,
  decision_maker_changed: 10,
  unclear: 5,
  chose_another_option: 0,
};

/** Full points from 60 to 365 days, a ramp up before and a slow fall after, to a floor of 3. */
function timePoints(days: number): number {
  if (!(days >= 0)) return 0;
  if (days < 60) return 15 * (days / 60);
  if (days <= 365) return 15;
  return Math.max(3, 15 - 12 * ((days - 365) / 365));
}

/** AC-R10.3a and AC-R10.3b. Factors sum to at most 100. */
export function score(opp: Opportunity, reason: StallReason, at: Date): RevivalScore {
  const days = (at.getTime() - t(opp.lastInteractionAt)) / DAY_MS;
  const msgs = Math.min(Math.max(opp.messageCount, 0), 20);
  const meets = Math.min(Math.max(opp.meetingCount, 0), 3);
  const stageIndex = Math.max(STAGES.indexOf(opp.stage), 0);
  const value = opp.valueQuoted !== null && opp.valueQuoted > 0 ? Math.min(10, (10 * Math.log10(1 + opp.valueQuoted)) / 6) : 0;
  const factors: RevivalFactor[] = [
    { name: "depth", points: (15 * msgs) / 20 + (10 * meets) / 3, max: 25 },
    { name: "stage", points: (20 * stageIndex) / (STAGES.length - 1), max: 20 },
    { name: "who_went_quiet", points: opp.lastMessageFrom === "them" ? 10 : 4, max: 10 },
    { name: "stall_reason", points: REASON_POINTS[reason], max: 20 },
    { name: "time_since_last", points: timePoints(days), max: 15 },
    { name: "value_quoted", points: value, max: 10 },
  ];
  if (reason === "chose_another_option") return { score: 0, factors, zeroReason: "They chose another option" };
  if (opp.lastMessageClearNo) return { score: 0, factors, zeroReason: "Their last message was a clear no" };
  const total = factors.reduce((s, f) => s + f.points, 0);
  return { score: Math.max(0, Math.min(100, Math.round(total))), factors, zeroReason: null };
}

export interface RevivalRequest {
  opportunity: Opportunity;
  stallReason: StallReason;
  channel: Channel;
  /**
   * The one honest reason to talk now: the user's chosen or written "why now" (CR1-R36.3, CR1-R36.4). It goes to the model as
   * the `context:now` source, which is user text: it frames the draft but never grounds a number (numbersNotInSources).
   */
  reasonNow: string;
  /** Confirmed facts only. Each id starts with `fact:`. */
  facts: SourceItem[];
  /** Id of a real thread with this Person (an email thread or WhatsApp chat). Null when there is none. */
  threadId: string | null;
  /** Subject of the real thread, for email. */
  threadSubject?: string | null;
  /** The user's own writing style, optional. */
  style?: string;
  /** AC-R10.5 facts. */
  saidNo: boolean;
  isMinor: boolean;
  /** ISO time of the last revival of this Person. */
  lastRevivedAt: string | null;
}

/**
 * A refused revival. `budget` is set when the AI budget refused the draft (GatewayError.refusal, CR2-R10.3): which limit ran
 * out and when its count resets, so the Revival page can say so.
 */
export type RevivalResult = { ok: true; draft: Draft } | { ok: false; reason: string; budget?: BudgetRefusal };

export interface RevivalDeps {
  gateway: Gateway;
  gate: ConsentGate;
  /** composeDraft's write (createDraftService): stores the draft only when the gate allows it (CR2-P2). */
  drafts: Pick<DraftWriter, "createIfAllowed">;
  people: PersonDirectory;
  system?: () => Date;
}

export const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

export interface RevivalEngine {
  draftRevival(req: RevivalRequest, ctx: WorkspaceContext): Promise<RevivalResult>;
}

export function createRevivalEngine(deps: RevivalDeps): RevivalEngine {
  const refuse = (reason: string): RevivalResult => ({ ok: false, reason });
  return {
    async draftRevival(req, ctx) {
      const personId = req.opportunity.personId;
      // AC-R10.5, checked before any model call so a refusal costs no tokens.
      const person = await deps.people.get(ctx.workspaceId, personId);
      if (!person) return refuse("This person could not be found, so no revival can be drafted");
      if (person.status === "withdrawn") return refuse("They withdrew, so no revival can be drafted");
      if (person.status === "erased") return refuse("This person's details were erased, so no revival can be drafted");
      const excluded = revivalExclusion(req, now(ctx, deps.system));
      if (excluded === "said_no") return refuse("They said no, so no revival can be drafted");
      if (excluded === "minor") return refuse("They are flagged as a minor, so no revival can be drafted");
      if (excluded === "cooldown") return refuse(`They were revived in the last ${REVIVE_COOLDOWN_DAYS} days, so no revival can be drafted`);
      let verdict: { allowed: boolean; reason?: string };
      try {
        // use "revival": the gate refuses a minor even under a guardian's receipt (AC-R38.5, AC-P11).
        verdict = await deps.gate.allow({ personId, purpose: "follow_up", channel: req.channel, use: "revival" }, ctx);
      } catch {
        verdict = { allowed: false, reason: "consent could not be checked" };
      }
      if (!verdict.allowed) return refuse(`No basis to contact them: ${verdict.reason || "consent could not be checked"}`);

      const sources: SourceItem[] = [...req.facts, { id: "context:stall", text: req.stallReason }, { id: "context:now", text: req.reasonNow }];
      if (req.threadId) sources.push({ id: `thread:${req.threadId}`, text: req.threadSubject ?? "an earlier thread" });
      if (req.style) sources.push({ id: "style:user", text: req.style });

      let out: { body: string; evidence_refs: string[] };
      let simulated: boolean;
      try {
        ({ output: out, simulated } = await runWithOrigin<{ body: string; evidence_refs: string[] }>(deps.gateway, "revival_draft", { sources }, ctx));
      } catch (e) {
        if (e instanceof GatewayError) {
          const refused = refuse(`The revival could not be written: ${e.message}`);
          return e.code === "budget" && isBudgetRefusal(e.refusal) ? { ...refused, budget: e.refusal } : refused;
        }
        throw e;
      }
      const body = typeof out?.body === "string" ? out.body.trim() : "";
      if (!body) return refuse("The revival could not be written: the text was empty");
      // The gateway guard enforces these too; they are repeated here so a gateway without the guard cannot slip a draft through.
      if (wordCount(body) > MAX_REVIVAL_WORDS) return refuse(`The revival could not be written: it was longer than ${MAX_REVIVAL_WORDS} words`);
      if (/^\s*re:/i.test(body) && !req.threadId) return refuse('The revival could not be written: it used "Re:" without a real thread');

      // CR2-R9.5: through composeDraft's core, origin "revival" (the gate's revival use), with the injection and number checks.
      const compose = createComposer({ drafts: deps.drafts, gate: deps.gate, people: deps.people, ownIdentifiers, saidNo: async () => req.saidNo });
      const r = await compose(
        {
          personId,
          purpose: "follow_up",
          channel: req.channel,
          origin: "revival",
          body,
          subject: req.channel === "email" && req.threadId && req.threadSubject ? `Re: ${req.threadSubject.replace(/^\s*re:\s*/i, "")}` : undefined,
          evidenceRefs: out.evidence_refs ?? [],
          simulated,
          // CR1-R38.2: stored so approve, edit and the desk's live check ground numbers as the Gateway's guard did.
          sources,
        },
        ctx,
      );
      return r.ok ? { ok: true, draft: r.draft } : refuse(r.blocked.message);
    },
  };
}

/**
 * AC-R10.1, AC-R10.5: true when a message from the other side is a clear "no". Fixed rules, English and Hinglish, so importers
 * can record it on each inbound interaction (interactions.clear_no, migration 0018). It errs towards "no": a polite refusal counts.
 */
const CLEAR_NO = [
  /\bnot interested\b/i,
  /\bno,? thank(s| you)\b/i,
  /\b(please )?(stop|don'?t) (messag|contact|email|writ|send)\w*/i,
  /\b(remove|unsubscribe) me\b/i,
  /\bwe (have )?(decided|chose|went) (to go )?with (another|someone else|a different)\b/i,
  /\bwe('| a)re not (going ahead|proceeding|buying)\b/i,
  /\bnahi chahiye\b/i,
  /\bzarurat nahi\b/i,
  /\bmat (bhejo|bhejiye|karo)\b/i,
];
export function isClearNo(text: string): boolean {
  return CLEAR_NO.some((re) => re.test(text));
}
