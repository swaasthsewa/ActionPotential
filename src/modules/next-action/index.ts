// Next_Action_Engine (AC-R9.2, AC-R9.2.1 to AC-R9.2.7). One open next action per Person: the rules run in order and the
// first match wins. Pure: the caller loads the facts and passes the Clock reading as `at`. The pipeline step that calls
// this for every Person (task 18.2 and 21.5) is not built yet, so nothing calls `nextAction` outside tests.
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { revivalExclusion } from "../revival/index.ts";

export type NextActionKind = "no_contact" | "review" | "follow_up" | "revive" | "nurture";

export interface NextAction {
  kind: NextActionKind;
  /** Plain-language reason shown to the user. */
  reason: string;
  /** ISO time the action is due. Null for `no_contact`, `review`, `revive` and `nurture`. */
  dueAt: string | null;
  /** False for `no_contact`, `review` and `nurture`: only `follow_up` and `revive` can be offered a Draft (AC-R9.2.7 for nurture). */
  draftable: boolean;
  /** The reason rests on a value a Simulator port made (a promise date or the stall reason), so it shows *Simulated* (CR1-R14.2). */
  simulated: boolean;
}

export interface NextActionFacts {
  status: "active" | "withdrawn" | "erased";
  /** When the Person withdrew, ISO. Used in the reason text. */
  withdrawnAt: string | null;
  /** Workspace offset from UTC in minutes (330 for +05:30), used to show the withdrawal date. Default 0. */
  utcOffsetMinutes?: number;
  /** True when a Basis for the Consent_Purpose `follow_up` exists now (the Consent_Gate answer). */
  hasFollowUpBasis: boolean;
  /** The Person wrote last and no answer from the user has followed. */
  awaitingMyReply: boolean;
  /** Promise dates (ISO) of open promises by the user. */
  promiseDueDates: string[];
  /** Some of those promises were read by a Simulator port (facts.simulated, CR1-R14.1). */
  promisesSimulated?: boolean;
  /** Events where the Person was tagged hot, with the Event time (ISO). */
  hotEventTimes: string[];
  opportunity: {
    stalled: boolean;
    /** 0 to 100. */
    revivalScore: number;
    stallReason: string;
    /** A Simulator port read the stall reason (CR1-R14.1). */
    stallReasonSimulated?: boolean;
  } | null;
  /** AC-R10.5 exclusions. */
  saidNo: boolean;
  isMinor: boolean;
  lastRevivedAt: string | null;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const HOT_WINDOW_DAYS = 3;
export const REVIVE_MIN_SCORE = 60;

function ms(iso: string): number {
  return new Date(iso).getTime();
}

/** AC-R10.5, for the checks the earlier rules have not already made. */
export function revivalExcluded(f: NextActionFacts, at: Date): boolean {
  return revivalExclusion(f, at) !== null;
}

/** Calendar date (YYYY-MM-DD) of an instant in the workspace offset. */
function localDate(iso: string, offsetMinutes: number): string {
  return new Date(ms(iso) + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function nextAction(f: NextActionFacts, at: Date): NextAction {
  const t = at.getTime();
  if (f.status === "withdrawn" || f.status === "erased") {
    const d = f.withdrawnAt && !Number.isNaN(ms(f.withdrawnAt)) ? localDate(f.withdrawnAt, f.utcOffsetMinutes ?? 0) : null;
    return { kind: "no_contact", reason: d ? `They withdrew on ${d}` : "They withdrew", dueAt: null, draftable: false, simulated: false };
  }
  if (!f.hasFollowUpBasis) {
    return { kind: "review", reason: "No basis to contact yet: ask first", dueAt: null, draftable: false, simulated: false };
  }
  if (f.awaitingMyReply) {
    return { kind: "follow_up", reason: "You owe them a reply", dueAt: at.toISOString(), draftable: true, simulated: false };
  }
  const due = f.promiseDueDates.map(ms).filter((p) => !Number.isNaN(p) && p <= t).sort((a, b) => a - b);
  if (due.length > 0) {
    return { kind: "follow_up", reason: "You made a promise that is due", dueAt: new Date(due[0]!).toISOString(), draftable: true, simulated: f.promisesSimulated === true };
  }
  const hot = f.hotEventTimes.map(ms).filter((e) => !Number.isNaN(e) && e <= t && t - e <= HOT_WINDOW_DAYS * DAY_MS).sort((a, b) => b - a);
  if (hot.length > 0) {
    return { kind: "follow_up", reason: "Tagged hot at an event in the last 3 days", dueAt: new Date(hot[0]! + 24 * HOUR_MS).toISOString(), draftable: true, simulated: false };
  }
  const o = f.opportunity;
  if (o && o.stalled && o.revivalScore >= REVIVE_MIN_SCORE && !revivalExcluded(f, at)) {
    return { kind: "revive", reason: o.stallReason, dueAt: null, draftable: true, simulated: o.stallReasonSimulated === true };
  }
  return { kind: "nurture", reason: "Nothing is due", dueAt: null, draftable: false, simulated: false };
}

/** Convenience for callers that hold a workspace context: reads the time from the Clock (AC-R27.7). */
export function nextActionNow(f: NextActionFacts, ctx: Pick<WorkspaceContext, "clockOffsetDays">, system?: () => Date): NextAction {
  return nextAction(f, now(ctx, system));
}
