// Today view-model (AC-R9.4b, AC-R9.4c, AC-R9.2.5, AC-R10.5; CR1-R5.2 for the hot and last-revival facts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { personFacts, revivedAfter, todayPageView, type OpportunityRaw, type PersonRaw } from "../../src/views/today.ts";
import { todaySummary, type TodayStore } from "../../src/modules/today/index.ts";
import { nextAction } from "../../src/modules/next-action/index.ts";
import type { Opportunity } from "../../src/modules/revival/index.ts";

const AT = new Date("2026-03-10T12:00:00Z");
const system = () => AT;
const daysAgo = (n: number) => new Date(AT.getTime() - n * 86_400_000).toISOString();
const ctx = { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 };
const person = (id: string, over: Partial<PersonRaw> = {}): PersonRaw => ({
  personId: id, status: "active", minor: false, withdrawnAt: null, hasFollowUpBasis: true, lastDirection: "outbound", promiseDueDates: [],
  hotEventTimes: [], lastDraftAt: null, ...over,
});
const opp = (id: string, personId: string, over: Partial<Opportunity> = {}): Opportunity => ({
  id, personId, status: "open", stage: "quoted", lastInteractionAt: daysAgo(100), lastMessageFrom: "them", lastMessageClearNo: false,
  messageCount: 10, meetingCount: 1, valueQuoted: 50000, recent: [], ...over,
});
const none: OpportunityRaw = { opportunities: [], stallReasons: {}, ctx };

test("a reply owed makes a follow-up; no Basis makes a review; withdrawn makes no contact", async () => {
  const facts = personFacts([person("a", { lastDirection: "inbound" }), person("b", { hasFollowUpBasis: false }), person("c", { status: "withdrawn" })], none, system);
  assert.equal(facts[0].facts.awaitingMyReply, true);
  const store: TodayStore = { reviewsWaiting: async () => 2, draftsWaiting: async () => 1, people: async () => facts, revivalCandidates: async () => 0 };
  const s = await todaySummary(store, ctx, system);
  assert.equal(s.followUpsDue, 1);
  assert.equal(s.reviewsWaiting, 2);
  assert.equal(s.draftsWaiting, 1);
});

test("a stalled, well-scored open deal is a revival candidate and carries its score", async () => {
  const o: OpportunityRaw = { opportunities: [opp("o1", "a")], stallReasons: { o1: "waiting_for_budget" }, ctx };
  const [f] = personFacts([person("a")], o, system);
  assert.equal(f.facts.opportunity?.stalled, true);
  assert.ok((f.facts.opportunity?.revivalScore ?? 0) > 0);
  const store: TodayStore = { reviewsWaiting: async () => 0, draftsWaiting: async () => 0, people: async () => [f], revivalCandidates: async () => 0 };
  const s = await todaySummary(store, ctx, system);
  assert.equal(f.facts.opportunity?.revivalScore, 77);
  // The person's next action is a revive; Today's revival count is /revival's own (CR2-R31.3), so it is the store's 0 here.
  assert.equal(nextAction(f.facts, AT).kind, "revive");
  assert.equal(s.revivalCandidates, 0);
});

test("a minor or a clear no is excluded from revival, and a fresh deal is not stalled", () => {
  const o: OpportunityRaw = { opportunities: [opp("o1", "a", { lastMessageClearNo: true }), opp("o2", "b", { lastInteractionAt: daysAgo(5) })], stallReasons: {}, ctx };
  const [a, b] = personFacts([person("a", { minor: true }), person("b")], o, system);
  assert.equal(a.facts.isMinor, true);
  assert.equal(a.facts.saidNo, true);
  assert.equal(b.facts.opportunity?.stalled, false);
});

test("page: error, empty, ready", async () => {
  assert.equal(todayPageView({ ok: false }).state, "error");
  const empty = todayPageView({ ok: true, summary: { reviewsWaiting: 0, followUpsDue: 0, revivalCandidates: 0, draftsWaiting: 0, sentence: "Nothing needs you today" } });
  assert.equal(empty.state, "empty");
  assert.equal(empty.action?.href, "/imports/new");
  const ready = todayPageView({ ok: true, summary: { reviewsWaiting: 1, followUpsDue: 3, revivalCandidates: 0, draftsWaiting: 2, sentence: "x" } });
  assert.equal(ready.state, "ready");
  assert.deepEqual(ready.lists.map((l) => [l.key, l.href]), [["follow_ups", "/pipeline"], ["reviews", "/review"], ["drafts", "/approvals"]]);
  assert.equal(ready.lists[0].label, "3 people need a follow-up this week");
  assert.equal(ready.lists[1].label, "1 item is waiting for your review");
});

test("CR1-R5.2: a hot capture within 3 days makes a follow-up due the next day; an older one does not", async () => {
  const facts = personFacts([person("a", { hotEventTimes: [daysAgo(2)] }), person("b", { hotEventTimes: [daysAgo(4)] })], none, system);
  assert.deepEqual(facts[0].facts.hotEventTimes, [daysAgo(2)]);
  const store: TodayStore = { reviewsWaiting: async () => 0, draftsWaiting: async () => 0, people: async () => facts, revivalCandidates: async () => 0 };
  assert.equal((await todaySummary(store, ctx, system)).followUpsDue, 1);
});

test("CR1-R5.2: a Draft after the deal went quiet is its last revival, so the person is not a revive candidate for 90 days", async () => {
  const o: OpportunityRaw = { opportunities: [opp("o1", "a"), opp("o2", "b"), opp("o3", "c")], stallReasons: { o1: "waiting_for_budget", o2: "waiting_for_budget", o3: "waiting_for_budget" }, ctx };
  const people = [person("a", { lastDraftAt: daysAgo(20) }), person("b", { lastDraftAt: daysAgo(120) }), person("c")];
  const facts = personFacts(people, o, system);
  assert.equal(facts[0].facts.lastRevivedAt, daysAgo(20), "a Draft after the last interaction is a revival");
  assert.equal(facts[1].facts.lastRevivedAt, null, "a Draft before the last interaction is not");
  assert.equal(facts[2].facts.lastRevivedAt, null);
  const store: TodayStore = { reviewsWaiting: async () => 0, draftsWaiting: async () => 0, people: async () => facts, revivalCandidates: async () => 0 };
  assert.deepEqual(facts.map((x) => nextAction(x.facts, AT).kind === "revive"), [false, true, true], "the person revived 20 days ago drops out");
  assert.equal((await todaySummary(store, ctx, system)).revivalCandidates, 0, "Today's revival count is the store's /revival count (CR2-R31.3)");
});

test("revivedAfter: later Draft only, no deal means no revival, unreadable times fail closed", () => {
  assert.equal(revivedAfter(daysAgo(1), daysAgo(10)), daysAgo(1));
  assert.equal(revivedAfter(daysAgo(10), daysAgo(1)), null);
  assert.equal(revivedAfter(daysAgo(10), daysAgo(10)), null);
  assert.equal(revivedAfter(null, daysAgo(10)), null);
  assert.equal(revivedAfter(daysAgo(1), null), null);
  assert.equal(revivedAfter("bad", daysAgo(10)), "bad");
  assert.equal(revivedAfter(daysAgo(1), "bad"), daysAgo(1));
});
