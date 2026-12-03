// View-model for the Today page (task 39, AC-R9.4b, AC-R9.4c, AC-R34.9, AC-R35.3; CR-01 task 21: CR1-R29.1 to CR1-R29.3, the
// header, KPI row and weekly brief; task 20.3 with CR1-R32.5, the reminders that "sent" Outcomes set). Pure: no I/O, no React.
// UNVERIFIED under Next.js. The counts come from todaySummary (src/modules/today), which runs the Next_Action_Engine.
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { detectStalled, score, STALL_REASONS, type Opportunity, type StallReason } from "../modules/revival/index.ts";
import type { NextActionFacts } from "../modules/next-action/index.ts";
import type { TodayPersonFacts, TodaySummary } from "../modules/today/index.ts";
import type { PageState } from "./imports.ts";
import { formatInr, rupeeAmountsIn } from "./money.ts";
import { reminderDue, userRemindersView, type TodayUserReminders, type UserRemindersView } from "./today-reminders.ts";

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

/** The four Today KPI values and the workspace they belong to (CR1-R29.2), as today-store.ts reads them. */
export interface TodayKpis {
  workspaceName: string;
  /** Sum of the open deals' quoted values, in paise, counted only with a confirmed price quote as Evidence and a valid basis. */
  quotedValueMinor: number;
  /** How many deals that sum covers. */
  quotedDeals: number;
  /** Hot Expo captures in the 72 hours up to the Workspace clock. */
  hotCaptures72h: number;
  /** People who are withdrawn, or whose newest Draft is blocked (see blockedCount in today-store.ts). */
  blockedCount: number;
}

/** An open reminder a "sent" Outcome created (CR1-R32.5), as today-store.ts remindersDue reads it. */
export interface TodayReminder {
  personId: string;
  name: string;
  /** Local calendar date, YYYY-MM-DD. */
  dueOn: string;
}

export interface TodayDashboard {
  summary: TodaySummary;
  kpis: TodayKpis;
  /** CR1-R32.5: reminders due by the end of the follow-up week, and the Workspace's local date they are read against. */
  reminders?: { today: string; items: TodayReminder[] };
  /** CR2-R21.1: the user's own reminders (src/modules/next-action), open and due by the end of the week. */
  userReminders?: TodayUserReminders;
}

export interface WeeklyBriefInput {
  workspaceName: string;
  quotedValueMinor: number;
  quotedDeals: number;
  /** Follow-up Drafts waiting for approval. */
  draftsWaiting: number;
  /** Stalled deals the Next_Action_Engine picks for revival. */
  revivalCandidates: number;
  blockedCount: number;
  /** A Demo_Copy: the brief says the numbers are sample data. */
  demo: boolean;
}

/** A confirmed price Fact of the deal's person: the extracted value ("Rs 2,00,000 for the full order") and its source quote. */
export interface PriceEvidence {
  value: string;
  quote: string;
}

/**
 * CR1-R29.2, prompts.md rule 3: a deal's quoted value counts only when the value comes from a price Fact with a quote, that
 * is, some Fact with a non-empty quote states exactly this amount in rupees (in its value, or failing that in its quote).
 * Opportunities keep no link to the Fact their value came from, so the amount is the link. No Fact, or a different amount,
 * gives false.
 */
export function quoteBacksValue(valueMinor: number, facts: readonly PriceEvidence[]): boolean {
  if (!Number.isSafeInteger(valueMinor) || valueMinor <= 0) return false;
  return facts.some((f) => {
    if (f.quote.trim() === "") return false;
    const fromValue = rupeeAmountsIn(f.value);
    return (fromValue.length > 0 ? fromValue : rupeeAmountsIn(f.quote)).includes(valueMinor);
  });
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * CR1-R29.3: the weekly team brief, one plain paragraph a user can paste into a team chat: quoted value, follow-ups waiting,
 * stalled deals ready and the drafts rule for people without a basis. No exclamation marks, no AC ids (OD-U).
 */
export function weeklyBrief(b: WeeklyBriefInput): string {
  const name = b.workspaceName.replace(/\s+/g, " ").trim() || "your workspace";
  const parts = [
    b.quotedDeals > 0
      ? `Weekly brief for ${name}: ${formatInr(b.quotedValueMinor)} quoted across ${count(b.quotedDeals, "deal", "deals")} with a valid basis.`
      : `Weekly brief for ${name}: no deal with a valid basis has a confirmed quote yet.`,
    b.draftsWaiting > 0 ? `${count(b.draftsWaiting, "follow-up is", "follow-ups are")} waiting for approval.` : "No follow-ups are waiting for approval.",
    b.revivalCandidates > 0
      ? `${count(b.revivalCandidates, "stalled deal is", "stalled deals are")} ready for revival.`
      : "No stalled deals are ready for revival.",
    b.blockedCount > 0
      ? `${count(b.blockedCount, "person is", "people are")} blocked or withdrawn, so drafting for them has stopped.`
      : "Nobody is blocked or withdrawn.",
    "Drafts for anyone without a valid basis are blocked automatically.",
  ];
  if (b.demo) parts.push("These numbers come from a demo copy with sample data.");
  return parts.join(" ");
}

export interface TodayKpiView {
  key: "quoted" | "reviews" | "hot" | "blocked";
  label: string;
  value: string;
  note: string | null;
  /** Show the Simulated tag beside the note (sample data in a Demo_Copy, AC-R34.15). */
  simulated: boolean;
  link: { href: string; label: string } | null;
  /** Card tint class from styles/components.css, or null for the plain card. */
  tint: "tint-sun" | null;
}

export interface TodayReminderView {
  personId: string;
  name: string;
  /** The person's page, where their Timeline shows whether they replied. */
  href: string;
  /** "Due today", "Due tomorrow", "Due on 12 Dec 2026" or "Overdue since 9 Dec 2026". */
  due: string;
  overdue: boolean;
}

export interface TodayRemindersView {
  label: string;
  note: string;
  items: TodayReminderView[];
}

export interface TodayDashboardView extends TodayPageView {
  /** "Today · Sharma Educational Supplies" (CR1-R29.1). Null when Today could not be loaded. */
  kicker: string | null;
  kpis: TodayKpiView[];
  /** The weekly brief text, or null when there is nothing to copy (error state). */
  brief: string | null;
  revival: { label: string; href: string } | null;
  /** CR1-R32.5: "Reminders due", the open reminders of "sent" Outcomes; null when there are none. */
  reminders: TodayRemindersView | null;
  /** CR2-R21.1: the user's reminders, due (with Done and Snooze) and coming up this week; null when there are none. */
  userReminders: UserRemindersView | null;
}

/** "Due today", "Due tomorrow", "Due on 12 Dec 2026" or "Overdue since 9 Dec 2026", read against the local date `today`. */
export { reminderDue };

/** CR1-R32.5: the reminders list, one line per reminder, each linking to the person. Null when there are none. */
export function remindersView(r: TodayDashboard["reminders"]): TodayRemindersView | null {
  if (!r || r.items.length === 0) return null;
  const n = r.items.length;
  return {
    label: "Reminders due",
    note: `You handed over ${plural(n, "this message", "these messages")} and marked ${plural(n, "it", "them")} as sent. Check whether they replied.`,
    items: r.items.map((i) => ({
      personId: i.personId,
      name: i.name.replace(/\s+/g, " ").trim() || "Someone in your people list",
      href: `/people/${encodeURIComponent(i.personId)}`,
      ...reminderDue(i.dueOn, r.today),
    })),
  };
}

/** The status sentence with the reminders counted first: "1 reminder is due this week; 2 people need a follow-up this week". */
export function sentenceWithReminders(sentence: string, reminders: number, nothing = "Nothing needs you today"): string {
  if (reminders <= 0) return sentence;
  const part = `${reminders} ${plural(reminders, "reminder is", "reminders are")} due this week`;
  return sentence === nothing ? part : `${part}; ${sentence}`;
}

/** CR1-R29.1, CR1-R29.2: the Today header, KPI row and brief, on top of the existing lists (todayPageView). */
export function todayDashboardView(load: { ok: true; dashboard: TodayDashboard; demo: boolean } | { ok: false }): TodayDashboardView {
  if (!load.ok) return { ...todayPageView({ ok: false }), kicker: null, kpis: [], brief: null, revival: null, reminders: null, userReminders: null };
  const { summary: s, kpis: k } = load.dashboard;
  const page = todayPageView({ ok: true, summary: s });
  const reminders = remindersView(load.dashboard.reminders);
  const userReminders = userRemindersView(load.dashboard.userReminders);
  // CR1-R32.5, CR2-R21.1: a reminder is something that needs the user, so Today is no longer empty and the sentence counts it.
  const reminderCount = (reminders?.items.length ?? 0) + (userReminders?.total ?? 0);
  const base: TodayPageView =
    reminderCount > 0
      ? { ...page, sentence: sentenceWithReminders(page.sentence, reminderCount), ...(page.state === "empty" ? { state: "ready" as const, action: null } : {}) }
      : page;
  const name = k.workspaceName.replace(/\s+/g, " ").trim();
  return {
    ...base,
    reminders,
    userReminders,
    kicker: name ? `Today · ${name}` : "Today",
    kpis: [
      { key: "quoted", label: "Quoted value", value: formatInr(k.quotedValueMinor), note: "Sum across confirmed quotes", simulated: load.demo, link: null, tint: null },
      { key: "reviews", label: "Open review items", value: String(s.reviewsWaiting), note: null, simulated: false, link: { href: "/review", label: "Open Review" }, tint: null },
      { key: "hot", label: "Hot Expo captures (under 72 h)", value: String(k.hotCaptures72h), note: null, simulated: false, link: null, tint: null },
      { key: "blocked", label: "Blocked or withdrawn", value: String(k.blockedCount), note: "Drafting halted automatically", simulated: false, link: null, tint: "tint-sun" },
    ],
    brief: weeklyBrief({
      workspaceName: k.workspaceName,
      quotedValueMinor: k.quotedValueMinor,
      quotedDeals: k.quotedDeals,
      draftsWaiting: s.draftsWaiting,
      revivalCandidates: s.revivalCandidates,
      blockedCount: k.blockedCount,
      demo: load.demo,
    }),
    revival: { label: `Review revival queue (${s.revivalCandidates})`, href: "/revival" },
  };
}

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
