// /revival view-model and the Revive action (task 23.5, AC-R10.3c, AC-R46.7); CR2-R10.3 (W1-C3: which AI budget ran out, and when it resets).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUDGET_ERROR_CODES,
  budgetLimitOf,
  budgetRefusalMessage,
  resetOnWords,
  revivalPageView,
  revivalRows,
  reviveAction,
  reviveErrorMessage,
  REVIVE_ERRORS,
  type RevivalData,
  type ReviveDeps,
} from "../../src/views/revival.ts";
import { BUDGET_LIMITS, type BudgetLimit } from "../../src/platform/ai-gateway/budget-contracts.ts";
import { checkText } from "../../scripts/check-copy.ts";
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

// ---- CR2-R10.3: which AI budget ran out, and when it resets ----

const budgetEngine = (limit: BudgetLimit): ReviveDeps["engine"] => ({
  draftRevival: async () => ({ ok: false, reason: "The revival could not be written: ai gateway refused (budget)", budget: { kind: "budget_refusal", limit, resetsAt: new Date("2026-03-11T00:00:00Z") } }),
});

test("CR2-R10.3: a budget refusal goes back with one fixed code per limit, never the reset time or other text", async () => {
  assert.deepEqual(BUDGET_LIMITS.map((l) => BUDGET_ERROR_CODES[l]), ["budget_daily", "budget_plan_day", "budget_plan_month"]);
  for (const limit of BUDGET_LIMITS) {
    const r = await reviveAction(deps({ engine: budgetEngine(limit) }), { opportunityId: "a", channel: "email", reasonNow: "x" });
    assert.equal(r.location, `/revival?error=${BUDGET_ERROR_CODES[limit]}`, limit);
    assert.equal(r.error, REVIVE_ERRORS[BUDGET_ERROR_CODES[limit]]);
    assert.equal(budgetLimitOf(new URL(r.location, "https://x.test").searchParams.get("error") ?? undefined), limit);
  }
  // A refusal with no budget limit stays the generic one.
  const plain = await reviveAction(deps({ engine: { draftRevival: async () => ({ ok: false, reason: "no" }) } }), { opportunityId: "a", channel: "email", reasonNow: "x" });
  assert.equal(plain.location, "/revival?error=refused");
  for (const bad of [undefined, "", "budget", "budget_weekly", "constructor", "toString"]) assert.equal(budgetLimitOf(bad), null, String(bad));
});

test("CR2-R10.3: each limit gets its own sentence with the reset written in the workspace time zone", () => {
  // 10 March 2026, 20:00 UTC = 11 March, 01:30 IST: the day count resets at 00:00 UTC on 11 March (05:30 IST).
  const at = new Date("2026-03-10T20:00:00Z");
  const clock = { at, timeZone: "Asia/Kolkata" };
  assert.equal(reviveErrorMessage("budget_daily", clock), "No revival draft was made. Today's AI budget for this site is used up. It resets on 11 March at 05:30 IST.");
  assert.equal(reviveErrorMessage("budget_plan_day", clock), "No revival draft was made. Your plan's AI tokens for today are used up. They reset on 11 March at 05:30 IST.");
  assert.equal(reviveErrorMessage("budget_plan_month", clock), "No revival draft was made. Your plan's AI tokens for this month are used up. They reset on 1 April.");
  // The three sentences differ, so the reader can tell which limit ran out.
  assert.equal(new Set(BUDGET_LIMITS.map((l) => budgetRefusalMessage(l, at, "Asia/Kolkata"))).size, 3);
  // In UTC, and with an unknown zone (read as UTC, and labelled so).
  assert.equal(resetOnWords("daily", new Date("2026-03-11T00:00:00Z"), "UTC"), "11 March at 00:00 UTC");
  assert.equal(resetOnWords("plan_day", new Date("2026-03-11T00:00:00Z"), "Mars/Olympus"), "11 March at 00:00 UTC");
  assert.equal(resetOnWords("plan_month", new Date("2026-04-01T00:00:00Z"), "Asia/Kolkata"), "1 April");
  // The month limit at the end of December resets on 1 January.
  assert.match(budgetRefusalMessage("plan_month", new Date("2026-12-31T10:00:00Z"), "Asia/Kolkata"), /They reset on 1 January\.$/);
});

test("CR2-R10.3: without the workspace clock the page shows the fixed words; the URL never supplies the text", () => {
  for (const limit of BUDGET_LIMITS) {
    const code = BUDGET_ERROR_CODES[limit];
    assert.equal(reviveErrorMessage(code), REVIVE_ERRORS[code]);
    assert.ok(!REVIVE_ERRORS[code].includes("resets on"));
  }
  assert.equal(reviveErrorMessage("budget_daily&resets=2099-01-01", { at: AT, timeZone: "UTC" }), null);
  const copy = [...BUDGET_LIMITS.map((l) => REVIVE_ERRORS[BUDGET_ERROR_CODES[l]]), ...BUDGET_LIMITS.map((l) => budgetRefusalMessage(l, AT, "Asia/Kolkata"))];
  for (const t of copy) {
    assert.ok(!t.includes("!"), t);
    assert.deepEqual(checkText("revival.ts", t), [], t);
  }
});
