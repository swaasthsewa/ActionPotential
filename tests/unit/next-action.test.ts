import { test } from "node:test";
import assert from "node:assert/strict";
import { nextAction, nextActionNow, type NextActionFacts } from "../../src/modules/next-action/index.ts";

const AT = new Date("2026-03-10T12:00:00.000Z");
const DAY = 86_400_000;
const ago = (ms: number) => new Date(AT.getTime() - ms).toISOString();

function facts(over: Partial<NextActionFacts> = {}): NextActionFacts {
  return {
    status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: false, promiseDueDates: [], hotEventTimes: [],
    opportunity: null, saidNo: false, isMinor: false, lastRevivedAt: null, ...over,
  };
}
const stalled = { stalled: true, revivalScore: 60, stallReason: "Went quiet after the quote" };

test("rule 1: withdrawn gives no_contact with the date", () => {
  const a = nextAction(facts({ status: "withdrawn", withdrawnAt: "2026-03-01T08:00:00Z" }), AT);
  assert.equal(a.kind, "no_contact");
  assert.equal(a.reason, "They withdrew on 2026-03-01");
});

test("rule 1: erased gives no_contact", () => {
  assert.equal(nextAction(facts({ status: "erased", withdrawnAt: "2026-03-01T08:00:00Z" }), AT).kind, "no_contact");
});

test("rule 2: no basis gives review", () => {
  const a = nextAction(facts({ hasFollowUpBasis: false }), AT);
  assert.equal(a.kind, "review");
  assert.equal(a.reason, "No basis to contact yet: ask first");
});

test("rule 3: awaiting my reply gives follow_up due today", () => {
  const a = nextAction(facts({ awaitingMyReply: true }), AT);
  assert.equal(a.kind, "follow_up");
  assert.equal(a.reason, "You owe them a reply");
  assert.equal(a.dueAt, AT.toISOString());
});

test("rule 4: due and overdue promises give follow_up on the promise date, earliest first", () => {
  const due = ago(DAY);
  const a = nextAction(facts({ promiseDueDates: [AT.toISOString(), due] }), AT);
  assert.equal(a.kind, "follow_up");
  assert.equal(a.dueAt, due);
  assert.equal(nextAction(facts({ promiseDueDates: [AT.toISOString()] }), AT).dueAt, AT.toISOString());
  assert.equal(nextAction(facts({ promiseDueDates: [new Date(AT.getTime() + 1).toISOString()] }), AT).kind, "nurture");
});

test("rule 5: hot within 3 days gives follow_up due 24h after the event; 3 days is in, just past is out", () => {
  const a = nextAction(facts({ hotEventTimes: [ago(2 * DAY)] }), AT);
  assert.equal(a.kind, "follow_up");
  assert.equal(a.dueAt, new Date(AT.getTime() - 2 * DAY + DAY).toISOString());
  assert.equal(nextAction(facts({ hotEventTimes: [ago(3 * DAY)] }), AT).kind, "follow_up");
  assert.equal(nextAction(facts({ hotEventTimes: [ago(3 * DAY + 1)] }), AT).kind, "nurture");
  assert.equal(nextAction(facts({ hotEventTimes: [new Date(AT.getTime() + 1000).toISOString()] }), AT).kind, "nurture");
});

test("rule 6: stalled with score 60 gives revive; 59 does not", () => {
  const a = nextAction(facts({ opportunity: stalled }), AT);
  assert.equal(a.kind, "revive");
  assert.equal(a.reason, "Went quiet after the quote");
  assert.equal(nextAction(facts({ opportunity: { ...stalled, revivalScore: 59 } }), AT).kind, "nurture");
  assert.equal(nextAction(facts({ opportunity: { ...stalled, stalled: false, revivalScore: 90 } }), AT).kind, "nurture");
});

test("rule 6: AC-R10.5 exclusions block revive, with a 90 day boundary", () => {
  assert.equal(nextAction(facts({ opportunity: stalled, saidNo: true }), AT).kind, "nurture");
  assert.equal(nextAction(facts({ opportunity: stalled, isMinor: true }), AT).kind, "nurture");
  assert.equal(nextAction(facts({ opportunity: stalled, lastRevivedAt: ago(89 * DAY) }), AT).kind, "nurture");
  assert.equal(nextAction(facts({ opportunity: stalled, lastRevivedAt: ago(90 * DAY) }), AT).kind, "revive");
});

test("rule 7: nothing matches gives nurture with no Draft", () => {
  const a = nextAction(facts(), AT);
  assert.equal(a.kind, "nurture");
  assert.equal(a.draftable, false);
  assert.equal(a.dueAt, null);
});

test("rule order: each earlier rule beats every later one", () => {
  const all = facts({
    status: "withdrawn", withdrawnAt: ago(DAY), hasFollowUpBasis: false, awaitingMyReply: true,
    promiseDueDates: [ago(DAY)], hotEventTimes: [ago(DAY)], opportunity: stalled,
  });
  assert.equal(nextAction(all, AT).kind, "no_contact");
  const r2 = { ...all, status: "active" as const };
  assert.equal(nextAction(r2, AT).kind, "review");
  const r3 = { ...r2, hasFollowUpBasis: true };
  assert.equal(nextAction(r3, AT).reason, "You owe them a reply");
  const r4 = { ...r3, awaitingMyReply: false };
  assert.equal(nextAction(r4, AT).dueAt, ago(DAY));
  assert.equal(nextAction(r4, AT).reason, "You made a promise that is due");
  const r5 = { ...r4, promiseDueDates: [] };
  assert.equal(nextAction(r5, AT).reason, "Tagged hot at an event in the last 3 days");
  const r6 = { ...r5, hotEventTimes: [] };
  assert.equal(nextAction(r6, AT).kind, "revive");
});

test("withdrawn Person is never revived even with a high score", () => {
  assert.equal(nextAction(facts({ status: "withdrawn", opportunity: { ...stalled, revivalScore: 100 } }), AT).kind, "no_contact");
});

test("nextActionNow reads the Clock including the workspace offset", () => {
  const sys = () => new Date("2026-03-01T00:00:00.000Z");
  const f = facts({ promiseDueDates: ["2026-03-05T00:00:00.000Z"] });
  assert.equal(nextActionNow(f, { clockOffsetDays: 0 }, sys).kind, "nurture");
  assert.equal(nextActionNow(f, { clockOffsetDays: 5 }, sys).kind, "follow_up");
});

test("only follow_up and revive are draftable; no_contact, review and nurture are not", () => {
  assert.equal(nextAction(facts({ status: "withdrawn" }), AT).draftable, false);
  assert.equal(nextAction(facts({ hasFollowUpBasis: false }), AT).draftable, false);
  assert.equal(nextAction(facts({ awaitingMyReply: true }), AT).draftable, true);
  assert.equal(nextAction(facts({ opportunity: stalled }), AT).draftable, true);
  assert.equal(nextAction(facts(), AT).draftable, false);
});

test("the withdrawal date is shown in the workspace offset, not UTC", () => {
  const w = "2026-03-01T20:00:00Z";
  assert.equal(nextAction(facts({ status: "withdrawn", withdrawnAt: w }), AT).reason, "They withdrew on 2026-03-01");
  assert.equal(nextAction(facts({ status: "withdrawn", withdrawnAt: w, utcOffsetMinutes: 330 }), AT).reason, "They withdrew on 2026-03-02");
  assert.equal(nextAction(facts({ status: "withdrawn", withdrawnAt: "2026-03-01T22:00:00Z", utcOffsetMinutes: -300 }), AT).reason, "They withdrew on 2026-03-01");
  assert.equal(nextAction(facts({ status: "withdrawn", withdrawnAt: "2026-03-01T02:00:00Z", utcOffsetMinutes: -300 }), AT).reason, "They withdrew on 2026-02-28");
});

test("without utcOffsetMinutes the withdrawal date is the UTC date (pinned fallback)", () => {
  const w = "2026-03-01T23:30:00Z";
  const omitted = nextAction(facts({ status: "withdrawn", withdrawnAt: w }), AT).reason;
  assert.equal(omitted, "They withdrew on 2026-03-01");
  assert.equal(omitted, nextAction(facts({ status: "withdrawn", withdrawnAt: w, utcOffsetMinutes: 0 }), AT).reason);
  assert.equal(nextAction(facts({ status: "withdrawn", withdrawnAt: w, utcOffsetMinutes: 330 }), AT).reason, "They withdrew on 2026-03-02");
});
