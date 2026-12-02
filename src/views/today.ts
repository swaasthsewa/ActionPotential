// View-model for the Today page (task 39, AC-R9.4b, AC-R9.4c, AC-R34.9, AC-R35.3). Pure: no I/O, no React.
// UNVERIFIED under Next.js. The counts come from todaySummary (src/modules/today), which runs the Next_Action_Engine.
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { detectStalled, score, STALL_REASONS, type Opportunity, type StallReason } from "../modules/revival/index.ts";
import type { NextActionFacts } from "../modules/next-action/index.ts";
import type { TodayPersonFacts, TodaySummary } from "../modules/today/index.ts";
import type { PageState } from "./imports.ts";

/** What one query round gathers about a Person, before the Next_Action_Engine reads it. */
export interface PersonRaw {
  personId: string;
  status: NextActionFacts["status"];
  minor: boolean;
  /** ISO time of the latest withdrawal, or null. */
  withdrawnAt: string | null;
  /** The Consent_Gate allows a follow_up Draft on at least one channel. */
  hasFollowUpBasis: boolean;
  /** Direction of the newest interaction, or null when there is none. */
  lastDirection: "inbound" | "outbound" | null;
  /** Promise dates (ISO) of open promises by the user. */
  promiseDueDates: string[];
  /** Some of those promises were read by a Simulator port (facts.simulated, CR1-R14.1). */
  promisesSimulated?: boolean;
  /** Times (ISO) the person was tagged hot at an Event (captures with tag hot), within the hot window (CR1-R5.2). */
  hotEventTimes: string[];
  /** ISO time of the person's newest Draft that was not skipped or blocked, or null. See revivedAfter. */
  lastDraftAt: string | null;
}

/**
 * AC-R10.5, CR1-R5.2: the last revival of a deal is a Draft made after the deal's last interaction (the rule lastDraftSince
 * applies for Revive). Null without a deal or a later Draft. An unreadable time counts as a revival, so the cooldown fails closed.
 */
export function revivedAfter(draftAt: string | null, since: string | null): string | null {
  if (draftAt === null || since === null) return null;
  const d = new Date(draftAt).getTime();
  const s = new Date(since).getTime();
  return Number.isNaN(d) || Number.isNaN(s) || d > s ? draftAt : null;
}

export interface OpportunityRaw {
  opportunities: Opportunity[];
  stallReasons: Record<string, string | null>;
  /** Opportunity ids whose stored stall reason a Simulator port read (opportunities.stall_reason_simulated, CR1-R14.1). */
  stallSimulated?: ReadonlySet<string>;
  ctx: WorkspaceContext & { stallWindowDays: number };
}

const asReason = (v: string | null | undefined): StallReason => (STALL_REASONS as readonly string[]).includes(v ?? "") ? (v as StallReason) : "unclear";

/** Joins the per-Person rows with the open Opportunities into the facts the Next_Action_Engine reads (AC-R9.2). */
export function personFacts(people: PersonRaw[], o: OpportunityRaw, system?: () => Date): TodayPersonFacts[] {
  const at = now(o.ctx, system);
  const stalled = new Set(detectStalled(o.opportunities, o.ctx, o.ctx.stallWindowDays, system).map((x) => x.id));
  const byPerson = new Map<string, Opportunity>();
  for (const opp of o.opportunities) {
    const prev = byPerson.get(opp.personId);
    if (!prev || opp.lastInteractionAt > prev.lastInteractionAt) byPerson.set(opp.personId, opp);
  }
  return people.map((p) => {
    const opp = byPerson.get(p.personId);
    const reason = opp ? asReason(o.stallReasons[opp.id]) : "unclear";
    return {
      personId: p.personId,
      facts: {
        status: p.status,
        withdrawnAt: p.withdrawnAt,
        hasFollowUpBasis: p.hasFollowUpBasis,
        awaitingMyReply: p.lastDirection === "inbound",
        promiseDueDates: p.promiseDueDates,
        promisesSimulated: p.promisesSimulated === true,
        hotEventTimes: p.hotEventTimes,
        opportunity: opp
          ? { stalled: stalled.has(opp.id), revivalScore: score(opp, reason, at).score, stallReason: reason, stallReasonSimulated: o.stallSimulated?.has(opp.id) === true }
          : null,
        saidNo: opp?.lastMessageClearNo ?? false,
        isMinor: p.minor,
        lastRevivedAt: revivedAfter(p.lastDraftAt, opp?.lastInteractionAt ?? null),
      },
    };
  });
}

export interface TodayListView {
  key: "follow_ups" | "reviews" | "drafts" | "revivals";
  label: string;
  count: number;
  href: string;
  linkLabel: string;
}

export interface TodayPageView {
  state: PageState;
  /** The one plain sentence that opens the page (ui.md rule 7, AC-R9.4b). */
  sentence: string;
  /** Lists with something in them, in the order the user should work them. */
  lists: TodayListView[];
  action: { label: string; href: string } | null;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

export function todayPageView(load: { ok: true; summary: TodaySummary } | { ok: false }): TodayPageView {
  if (!load.ok) return { state: "error", sentence: "Today could not be loaded", lists: [], action: { label: "Try again", href: "/" } };
  const s = load.summary;
  const all: TodayListView[] = [
    { key: "follow_ups", label: `${s.followUpsDue} ${plural(s.followUpsDue, "person needs", "people need")} a follow-up this week`, count: s.followUpsDue, href: "/pipeline", linkLabel: "See your pipeline" },
    { key: "reviews", label: `${s.reviewsWaiting} ${plural(s.reviewsWaiting, "item is", "items are")} waiting for your review`, count: s.reviewsWaiting, href: "/review", linkLabel: "Open the review queue" },
    { key: "drafts", label: `${s.draftsWaiting} ${plural(s.draftsWaiting, "draft is", "drafts are")} waiting for your approval`, count: s.draftsWaiting, href: "/approvals", linkLabel: "Open the approval desk" },
    { key: "revivals", label: `${s.revivalCandidates} ${plural(s.revivalCandidates, "stalled deal is", "stalled deals are")} worth reviving`, count: s.revivalCandidates, href: "/revival", linkLabel: "See stalled deals" },
  ];
  const lists = all.filter((l) => l.count > 0);
  if (lists.length === 0) return { state: "empty", sentence: s.sentence, lists, action: { label: "Add an import", href: "/imports/new" } };
  return { state: "ready", sentence: s.sentence, lists, action: null };
}
