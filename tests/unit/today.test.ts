// Today summary tests. AC-R9.4c, AC-R34.9.
import { test } from "node:test";
import assert from "node:assert/strict";
import { todaySentence, todaySummary, type TodayPersonFacts, type TodayStore } from "../../src/modules/today/index.ts";
import { nextAction, type NextActionFacts } from "../../src/modules/next-action/index.ts";

const SYSTEM = () => new Date("2026-03-10T12:00:00.000Z");
const ctx = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

function facts(over: Partial<NextActionFacts> = {}): NextActionFacts {
  return {
    status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: false, promiseDueDates: [], hotEventTimes: [],
    opportunity: null, saidNo: false, isMinor: false, lastRevivedAt: null, ...over,
  };
}
const person = (id: string, over: Partial<NextActionFacts> = {}): TodayPersonFacts => ({ personId: id, facts: facts(over) });
/** `revivals` is the store's /revival count (CR2-R31.3); the Postgres store reads it with countRevivalCandidates. */
const store = (people: TodayPersonFacts[], reviews = 0, drafts = 0, revivals = 0): TodayStore => ({
  reviewsWaiting: async () => reviews,
  draftsWaiting: async () => drafts,
  people: async () => people,
  revivalCandidates: async () => revivals,
});

test("the sentence names follow-ups and reviews, as in the spec example", () => {
  assert.equal(
    todaySentence({ followUpsDue: 12, reviewsWaiting: 3, draftsWaiting: 0, revivalCandidates: 0 }),
    "12 people need a follow-up this week; 3 items are waiting for your review",
  );
  assert.equal(todaySentence({ followUpsDue: 1, reviewsWaiting: 1, draftsWaiting: 1, revivalCandidates: 1 }),
    "1 person needs a follow-up this week; 1 item is waiting for your review; 1 draft is waiting for your approval; 1 stalled deal is worth reviving");
  assert.equal(todaySentence({ followUpsDue: 0, reviewsWaiting: 0, draftsWaiting: 0, revivalCandidates: 0 }), "Nothing needs you today");
});

test("counts follow-ups from the next-action rules, and reviews, drafts and revival candidates from the store", async () => {
  const stalled = { stalled: true, revivalScore: 80, stallReason: "Went quiet after the quote" };
  const s = await todaySummary(
    store([
      person("a", { awaitingMyReply: true }),
      person("b", { promiseDueDates: ["2026-03-09T00:00:00Z"] }),
      person("c", { opportunity: stalled }),
      person("d", { status: "withdrawn", withdrawnAt: "2026-03-01T00:00:00Z" }),
      person("e", { hasFollowUpBasis: false }),
      person("f"),
    ], 3, 2, 1),
    ctx,
    SYSTEM,
  );
  assert.deepEqual({ ...s, sentence: "" }, { reviewsWaiting: 3, followUpsDue: 2, revivalCandidates: 1, draftsWaiting: 2, sentence: "" });
  assert.equal(s.sentence, "2 people need a follow-up this week; 3 items are waiting for your review; 2 drafts are waiting for your approval; 1 stalled deal is worth reviving");
});

test("a withdrawn person is never counted as a follow-up or revival", async () => {
  const stalled = { stalled: true, revivalScore: 90, stallReason: "x" };
  const withdrawn = person("a", { status: "withdrawn", awaitingMyReply: true, opportunity: stalled });
  const s = await todaySummary(store([withdrawn]), ctx, SYSTEM);
  assert.equal(s.followUpsDue, 0);
  // The revival count is /revival's (revivalRows leaves withdrawn people out, CR1-R37.3); the person page never offers a revive.
  assert.equal(s.revivalCandidates, 0);
  assert.notEqual(nextAction(withdrawn.facts, SYSTEM()).kind, "revive");
});

test("CR2-R31.3 (W5-02): the revival count is the store's /revival count, not the people whose next action is revive", async () => {
  const stalled = { stalled: true, revivalScore: 80, stallReason: "Went quiet after the quote" };
  const asked: unknown[][] = [];
  const s0: TodayStore = { ...store([person("c", { opportunity: stalled })]), revivalCandidates: async (...args) => (asked.push(args), 0) };
  const zero = await todaySummary(s0, ctx, SYSTEM);
  assert.equal(nextAction(facts({ opportunity: stalled }), SYSTEM()).kind, "revive", "the person page would offer a revive");
  assert.equal(zero.revivalCandidates, 0, "but /revival lists nothing, so Today counts nothing");
  assert.doesNotMatch(zero.sentence, /reviving/);
  assert.deepEqual(asked, [[ctx.workspaceId, SYSTEM]], "asked for this workspace at the same reading time");
  const three = await todaySummary(store([], 0, 0, 3), ctx, SYSTEM);
  assert.equal(three.revivalCandidates, 3, "a deal /revival lists counts even with no next action of kind revive");
  assert.equal(three.sentence, "3 stalled deals are worth reviving");
});

test("the Clock offset moves the reading time", async () => {
  // Hot event 2 days ago is due 1 day after the event, so it is due now; with the clock 10 days ahead it has aged out of the hot window.
  const p = [person("a", { hotEventTimes: ["2026-03-08T12:00:00Z"] })];
  assert.equal((await todaySummary(store(p), ctx, SYSTEM)).followUpsDue, 1);
  assert.equal((await todaySummary(store(p), { ...ctx, clockOffsetDays: 10 }, SYSTEM)).followUpsDue, 0);
});
