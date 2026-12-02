// CR1-R36.3, CR1-R36.4 (CR-01 tasks 28.2 and 28.3): Revive drafts through the engine with the chosen why-now reason and the
// channel. The chip is looked up in the server's own chips; a fact chip's quote is the only fact evidence; the reason is user
// text and never grounds a number; email goes on the existing thread. The Simulator's draft cites the fact and states the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviveAction, REVIVE_ERRORS, type ReviveDeps } from "../../src/views/revival.ts";
import { whyNowChips } from "../../src/modules/revival/why-now.ts";
import type { Opportunity, RevivalRequest } from "../../src/modules/revival/index.ts";
import { simulateRevival } from "../../src/platform/simulators/extract-rules.ts";
import { wrapData } from "../../src/platform/ai-gateway/index.ts";
import { draftGuard } from "../../src/platform/ai-gateway/draft-guard.ts";

const AT = new Date("2026-12-01T06:30:00Z");
const ago = (d: number): string => new Date(AT.getTime() - d * 86_400_000).toISOString();
const opp: Opportunity = {
  id: "o1", personId: "p1", status: "open", stage: "negotiating", lastInteractionAt: ago(120), lastMessageFrom: "them", lastMessageClearNo: false,
  messageCount: 20, meetingCount: 1, valueQuoted: 200_000, recent: [],
};
const CHIPS = whyNowChips(
  { promises: [], quotes: [{ id: "i3", quote: "Quoted Rs 2,00,000 for the full order", amountMinor: 20_000_000, at: ago(156), interactionId: "i3", simulated: false }], specs: [], visits: [], dealValueMinor: 20_000_000 },
  "2026-12-01",
);
const [QUOTE, BUDGET] = CHIPS;

function deps(calls: RevivalRequest[], over: Partial<ReviveDeps> = {}): ReviveDeps {
  return {
    ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 },
    system: () => AT,
    gate: { allow: async () => ({ allowed: true }) },
    loadOpportunity: async (_w, id) => (id === "o1" ? opp : null),
    stallReason: async () => "went_quiet_after_price",
    personFacts: async () => ({ minor: false, lastInboundClearNo: false }),
    lastRevivedAt: async () => null,
    whyNow: async () => CHIPS,
    thread: async () => ({ id: "t1", subject: "Catalogue for the new term" }),
    engine: { draftRevival: async (req) => { calls.push(req); return { ok: true, draft: {} as never }; } },
    ...over,
  };
}

test("the preselected fact chip: its reason and its quote go to the engine, on WhatsApp with no thread", async () => {
  const calls: RevivalRequest[] = [];
  const r = await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: QUOTE.id, reasonNow: QUOTE.reason, reasonDefault: QUOTE.reason });
  assert.equal(r.location, "/approvals");
  assert.equal(calls[0].reasonNow, "I have an updated quote for you, following the ₹2,00,000 one.");
  assert.deepEqual(calls[0].facts, [{ id: "fact:quote:i3", text: "Quoted Rs 2,00,000 for the full order" }]);
  assert.equal(calls[0].channel, "whatsapp");
  assert.equal(calls[0].threadId, null);
});

test("without script, a newly chosen chip wins over the drawn text; typed words always win", async () => {
  const calls: RevivalRequest[] = [];
  await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: BUDGET.id, reasonNow: QUOTE.reason, reasonDefault: QUOTE.reason });
  assert.equal(calls[0].reasonNow, BUDGET.reason);
  assert.deepEqual(calls[0].facts, [], "a generic chip carries no evidence");
  await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: QUOTE.id, reasonNow: "Our new term prices start next month.", reasonDefault: QUOTE.reason });
  assert.equal(calls[1].reasonNow, "Our new term prices start next month.");
  assert.deepEqual(calls[1].facts.map((f) => f.id), ["fact:quote:i3"]);
});

test("a chip id the server did not build is ignored, and an empty reason with no chip is refused", async () => {
  const calls: RevivalRequest[] = [];
  const forged = await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: "fact:anything", reasonNow: "", reasonDefault: "" });
  assert.equal(forged.error, REVIVE_ERRORS.badForm);
  assert.equal(calls.length, 0);
});

test("CR1-R36.4: a number in the reason must be in the chosen chip's quote or the thread; user text never grounds it", async () => {
  const calls: RevivalRequest[] = [];
  const typed = await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: BUDGET.id, reasonNow: "We can do 99999 units this week.", reasonDefault: QUOTE.reason });
  assert.equal(typed.location, "/revival?error=reason_digits");
  assert.equal(typed.error, REVIVE_ERRORS.reason_digits);
  const generic = await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: BUDGET.id, reasonNow: "Following the ₹2,00,000 quote.", reasonDefault: QUOTE.reason });
  assert.equal(generic.location, "/revival?error=reason_digits", "a generic chip never grounds a number");
  assert.equal(calls.length, 0);
  const grounded = await reviveAction(deps(calls), { opportunityId: "o1", channel: "whatsapp", chip: QUOTE.id, reasonNow: "Following the ₹2,00,000 quote.", reasonDefault: QUOTE.reason });
  assert.equal(grounded.location, "/approvals");
});

test("CR1-R36.4: email goes on the existing thread; without one it is a new message", async () => {
  const calls: RevivalRequest[] = [];
  await reviveAction(deps(calls), { opportunityId: "o1", channel: "email", chip: QUOTE.id, reasonNow: QUOTE.reason, reasonDefault: QUOTE.reason });
  assert.equal(calls[0].threadId, "t1");
  assert.equal(calls[0].threadSubject, "Catalogue for the new term");
  await reviveAction(deps(calls, { thread: async () => null }), { opportunityId: "o1", channel: "email", chip: QUOTE.id, reasonNow: QUOTE.reason, reasonDefault: QUOTE.reason });
  assert.equal(calls[1].threadId, null);
});

test("a failing check still refuses before the reason is used, with the gate's reason", async () => {
  const calls: RevivalRequest[] = [];
  const r = await reviveAction(deps(calls, { lastRevivedAt: async () => ago(3) }), { opportunityId: "o1", channel: "whatsapp", chip: QUOTE.id, reasonNow: QUOTE.reason, reasonDefault: QUOTE.reason });
  assert.equal(r.location, "/revival?error=cooldown");
  assert.equal(calls.length, 0);
});

test("the Simulator's revival states the chip's reason, cites the fact and passes the real guard", () => {
  const sources = [{ id: "fact:quote:i3", text: "Quoted Rs 2,00,000 for the full order" }, { id: "context:stall", text: "went_quiet_after_price" }, { id: "context:now", text: QUOTE.reason }];
  const out = simulateRevival(wrapData(sources));
  assert.equal(out.body, "Hello, I have an updated quote for you, following the ₹2,00,000 one. Would it help to talk about the price again? If now is not a good time, just tell me and I will not follow up.");
  assert.deepEqual(out.evidence_refs, ["fact:quote:i3"]);
  assert.equal(draftGuard(70)(out, { sources }), null);
  // Without the fact, the same number in the reason alone is refused by the guard.
  const reasonOnly = sources.filter((s) => s.id !== "fact:quote:i3");
  const bare = simulateRevival(wrapData(reasonOnly));
  assert.match(draftGuard(70)(bare, { sources: reasonOnly }) ?? "", /states "2,00,000" which no confirmed fact contains/);
});
