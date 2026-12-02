import { test } from "node:test";
import assert from "node:assert/strict";
import { revivalPageView, revivalRows, reviveAction, reviveErrorMessage, REVIVE_ERRORS, type RevivalData, type ReviveDeps } from "../../src/views/revival.ts";
import type { Opportunity } from "../../src/modules/revival/index.ts";

const AT = new Date("2026-03-10T12:00:00Z");
const system = () => AT;
const daysAgo = (n: number) => new Date(AT.getTime() - n * 86_400_000).toISOString();
const opp = (id: string, over: Partial<Opportunity> = {}): Opportunity => ({
  id, personId: `p-${id}`, status: "open", stage: "quoted", lastInteractionAt: daysAgo(100), lastMessageFrom: "them", lastMessageClearNo: false,
  messageCount: 10, meetingCount: 1, valueQuoted: 50000, recent: [{ id: "i1", text: "Asked for the price" }, { id: "i2", text: "Sent the quote" }], ...over,
});
const data = (opps: Opportunity[], reasons: Record<string, string | null> = {}): RevivalData => ({
  opportunities: opps, stallReasons: reasons, names: { "p-a": "Asha", "p-b": "Ben" }, ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 },
});

test("candidates are in score order with factors, reason, evidence and last contact", () => {
  const rows = revivalRows(data([opp("a", { messageCount: 2, meetingCount: 0 }), opp("b")], { a: "timing", b: "waiting_for_budget" }), system);
  assert.deepEqual(rows.map((r) => r.opportunityId), ["b", "a"]);
  assert.ok(rows[0].score > rows[1].score);
  assert.equal(rows[0].name, "Ben");
  assert.equal(rows[0].stallReason, "They are waiting for budget");
  assert.equal(rows[0].factors.length, 6);
  assert.equal(Math.round(rows[0].factors.reduce((s, f) => s + f.points, 0)), rows[0].score);
  assert.deepEqual(rows[0].evidence, ["Asked for the price", "Sent the quote"]);
  assert.equal(rows[0].daysQuiet, 100);
});

test("not stalled, clear no, or zero score are left out", () => {
  const rows = revivalRows(data([opp("a", { lastInteractionAt: daysAgo(10) }), opp("b", { lastMessageClearNo: true }), opp("c"), opp("d")], { c: "chose_another_option", d: "timing" }), system);
  assert.deepEqual(rows.map((r) => r.opportunityId), ["d"]);
});

test("an unknown stored reason reads as unclear, and the stall window comes from the workspace", () => {
  const d = data([opp("a", { lastInteractionAt: daysAgo(30) })], { a: "bogus" });
  assert.equal(revivalRows(d, system).length, 0);
  d.ctx.stallWindowDays = 20;
  assert.equal(revivalRows(d, system)[0].stallReason, "The reason is not clear");
});

test("page states", () => {
  assert.equal(revivalPageView({ ok: false }).state, "error");
  const empty = revivalPageView({ ok: true, data: data([]) }, system);
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "No stalled deals are worth reviving right now");
  const ready = revivalPageView({ ok: true, data: data([opp("a")]) }, system);
  assert.equal(ready.state, "ready");
  assert.equal(ready.sentence, "1 stalled deal is worth reviving");
});

function deps(over: Partial<ReviveDeps> = {}, calls: unknown[] = []): ReviveDeps {
  return {
    ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 },
    system,
    gate: { allow: async () => ({ allowed: true }) },
    loadOpportunity: async (_w, id) => (id === "a" ? opp("a") : null),
    stallReason: async () => "timing",
    personFacts: async () => ({ minor: false, lastInboundClearNo: false }),
    lastRevivedAt: async () => null,
    engine: { draftRevival: async (req) => { calls.push(req); return { ok: true, draft: {} as never }; } },
    ...over,
  };
}

test("revive creates a draft request and goes to the approval desk", async () => {
  const calls: { stallReason: string; channel: string; reasonNow: string; facts: unknown[] }[] = [];
  const r = await reviveAction(deps({}, calls), { opportunityId: "a", channel: "email", reasonNow: " New batch in April " });
  assert.equal(r.location, "/approvals");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].channel, "email");
  assert.equal(calls[0].reasonNow, "New batch in April");
  assert.equal(calls[0].stallReason, "timing");
});

test("revive refuses bad input without calling the engine", async () => {
  const calls: unknown[] = [];
  const d = deps({}, calls);
  for (const form of [{}, { opportunityId: "a", channel: "sms", reasonNow: "x" }, { opportunityId: "a", channel: "email", reasonNow: "   " }, { opportunityId: 5, channel: "email", reasonNow: "x" }]) {
    assert.equal((await reviveAction(d, form)).error, REVIVE_ERRORS.badForm);
  }
  assert.equal((await reviveAction(d, { opportunityId: "a", channel: "email", reasonNow: "x".repeat(501) })).error, REVIVE_ERRORS.tooLong);
  assert.equal((await reviveAction(d, { opportunityId: "zz", channel: "email", reasonNow: "x" })).error, REVIVE_ERRORS.notFound);
  assert.equal(calls.length, 0);
});

test("engine refusal reason and engine failure both come back as plain messages", async () => {
  const refused = await reviveAction(deps({ engine: { draftRevival: async () => ({ ok: false, reason: "They withdrew, so no revival can be drafted" }) } }), { opportunityId: "a", channel: "email", reasonNow: "x" });
  assert.equal(refused.error, REVIVE_ERRORS.refused);
  assert.equal(refused.location, "/revival?error=refused");
  assert.equal(reviveErrorMessage("refused"), REVIVE_ERRORS.refused);
  assert.equal(reviveErrorMessage("Call 555-0100 now"), null);
  assert.equal(reviveErrorMessage("constructor"), null);
  const failed = await reviveAction(deps({ engine: { draftRevival: async () => { throw new Error("boom"); } } }), { opportunityId: "a", channel: "email", reasonNow: "x" });
  assert.equal(failed.error, REVIVE_ERRORS.unavailable);
});
