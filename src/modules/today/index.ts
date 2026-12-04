// Today summary (AC-R9.4c, AC-R34.9): counts of reviews waiting, follow-ups due, revival candidates and Drafts waiting,
// and the one plain sentence that opens each page. Pure functions over a store port; the Postgres store is not built yet.
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { nextAction, type NextActionFacts } from "../next-action/index.ts";

export interface TodayPersonFacts {
  personId: string;
  facts: NextActionFacts;
}

/** What the summary reads. An adapter answers for one Workspace (the transaction scopes it). */
export interface TodayStore {
  /** Review_Queue items waiting for the user. */
  reviewsWaiting(workspaceId: string): Promise<number>;
  /** Drafts with status "waiting". */
  draftsWaiting(workspaceId: string): Promise<number>;
  /** Next-action facts for every Person in the Workspace. */
  people(workspaceId: string): Promise<TodayPersonFacts[]>;
  /**
   * CR2-R31.3 (W5-02): how many deals /revival lists for the Workspace at its Clock (demo offset included). The Postgres store
   * answers with countRevivalCandidates (src/views/revival-store.ts), the count /revival's cards come from.
   */
  revivalCandidates(workspaceId: string, system?: () => Date): Promise<number>;
}

export interface TodaySummary {
  reviewsWaiting: number;
  /** People whose next action is a follow-up due within the week. */
  followUpsDue: number;
  /** Deals /revival lists (CR2-R31.3), so the Today button and the Revival page show the same number. */
  revivalCandidates: number;
  draftsWaiting: number;
  /** One plain sentence of where things stand (AC-R34.9). */
  sentence: string;
}

export const FOLLOW_UP_WEEK_DAYS = 7;
const DAY_MS = 86_400_000;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "12 people need a follow-up this week; 3 imports are waiting for your review". Zero parts are left out. */
export function todaySentence(c: Pick<TodaySummary, "reviewsWaiting" | "followUpsDue" | "revivalCandidates" | "draftsWaiting">): string {
  const parts: string[] = [];
  if (c.followUpsDue > 0) parts.push(`${c.followUpsDue} ${c.followUpsDue === 1 ? "person needs" : "people need"} a follow-up this week`);
  if (c.reviewsWaiting > 0) parts.push(`${c.reviewsWaiting} ${c.reviewsWaiting === 1 ? "item is" : "items are"} waiting for your review`);
  if (c.draftsWaiting > 0) parts.push(`${plural(c.draftsWaiting, "draft is", "drafts are")} waiting for your approval`);
  if (c.revivalCandidates > 0) parts.push(`${plural(c.revivalCandidates, "stalled deal is", "stalled deals are")} worth reviving`);
  return parts.length === 0 ? "Nothing needs you today" : parts.join("; ");
}

/**
 * Follow-ups follow the Next_Action_Engine, so the Today page and the person page never disagree. Revival candidates are the
 * deals /revival lists (CR2-R31.3), read from the store, so the Today page and the Revival page never disagree.
 */
export async function todaySummary(store: TodayStore, ctx: WorkspaceContext, system?: () => Date): Promise<TodaySummary> {
  const at = now(ctx, system);
  const [reviewsWaiting, draftsWaiting, people, revivalCandidates] = await Promise.all([
    store.reviewsWaiting(ctx.workspaceId),
    store.draftsWaiting(ctx.workspaceId),
    store.people(ctx.workspaceId),
    store.revivalCandidates(ctx.workspaceId, system),
  ]);
  const weekEnd = at.getTime() + FOLLOW_UP_WEEK_DAYS * DAY_MS;
  let followUpsDue = 0;
  for (const p of people) {
    const a = nextAction(p.facts, at);
    if (a.kind === "follow_up" && a.dueAt !== null && new Date(a.dueAt).getTime() <= weekEnd) followUpsDue++;
  }
  const counts = { reviewsWaiting, followUpsDue, revivalCandidates, draftsWaiting };
  return { ...counts, sentence: todaySentence(counts) };
}
