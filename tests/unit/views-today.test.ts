import { test } from "node:test";
import assert from "node:assert/strict";
import { personFacts, todayPageView, type OpportunityRaw, type PersonRaw } from "../../src/views/today.ts";
import { todaySummary, type TodayStore } from "../../src/modules/today/index.ts";
import type { Opportunity } from "../../src/modules/revival/index.ts";

const AT = new Date("2026-03-10T12:00:00Z");
const system = () => AT;
const daysAgo = (n: number) => new Date(AT.getTime() - n * 86_400_000).toISOString();
const ctx = { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 };
const person = (id: string, over: Partial<PersonRaw> = {}): PersonRaw => ({
  personId: id, status: "active", minor: false, withdrawnAt: null, hasFollowUpBasis: true, lastDirection: "outbound", promiseDueDates: [], ...over,
});
const opp = (id: string, personId: string, over: Partial<Opportunity> = {}): Opportunity => ({
  id, personId, status: "open", stage: "quoted", lastInteractionAt: daysAgo(100), lastMessageFrom: "them", lastMessageClearNo: false,
  messageCount: 10, meetingCount: 1, valueQuoted: 50000, recent: [], ...over,
});
const none: OpportunityRaw = { opportunities: [], stallReasons: {}, ctx };

test("a reply owed makes a follow-up; no Basis makes a review; withdrawn makes no contact", async () => {
  const facts = personFacts([person("a", { lastDirection: "inbound" }), person("b", { hasFollowUpBasis: false }), person("c", { status: "withdrawn" })], none, system);
  assert.equal(facts[0].facts.awaitingMyReply, true);
  const store: TodayStore = { reviewsWaiting: async () => 2, draftsWaiting: async () => 1, people: async () => facts };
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
  const store: TodayStore = { reviewsWaiting: async () => 0, draftsWaiting: async () => 0, people: async () => [f] };
  const s = await todaySummary(store, ctx, system);
  assert.equal(f.facts.opportunity?.revivalScore, 77);
  assert.equal(s.revivalCandidates, 1);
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
