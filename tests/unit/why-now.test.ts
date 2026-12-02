// CR1-R36.3, AC-R10.7 (original task 55, CR-01 task 28.2): why-now chips list the person's own facts first, each with its
// quote, and preselect only a fact chip; the generic chips follow, are never preselected and hold no digits; a chip fills the
// editable reason, and resolveReason picks the reason a Revive submits with or without script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GENERIC_CHIPS, lastQuote, promisedItem, resolveReason, specItem, whyNowChips, type WhyNowRecords } from "../../src/modules/revival/why-now.ts";

const TODAY = "2026-12-01";
const none: WhyNowRecords = { promises: [], quotes: [], specs: [], visits: [] };
const kabirQuote = { id: "i15", quote: "Quoted Rs 2,00,000 for the full order", amountMinor: 20_000_000, at: "2026-06-28T06:30:00Z", interactionId: "i15", simulated: false };

test("fact chips come first in a fixed order, and only the first fact chip is preselected", () => {
  const chips = whyNowChips(
    {
      promises: [{ id: "p1", due: "2026-11-20", quote: "[20/11/2026, 10:15] You: Main kal tak sample set bhej dunga", simulated: true }],
      quotes: [kabirQuote],
      specs: [{ id: "n1", value: "need 2,000 notebooks before term starts", quote: "We need 2,000 notebooks before term starts", at: "2026-05-01T00:00:00Z", simulated: false }],
      visits: [{ id: "c1", event: "Delhi Stationery Expo", at: "2026-11-28T05:00:00Z" }],
      dealValueMinor: 20_000_000,
    },
    TODAY,
  );
  assert.deepEqual(chips.map((c) => c.kind), ["promise", "quote", "spec", "visit", "budget_close", "dispatch_slot"]);
  assert.deepEqual(chips.map((c) => c.preselected), [true, false, false, false, false, false]);
  assert.deepEqual(chips.map((c) => c.fact), [true, true, true, true, false, false]);
  assert.equal(chips[0].label, "The sample set you promised is ready");
  assert.equal(chips[0].reason, "The sample set I promised is ready.");
  assert.deepEqual(chips[0].evidence, { sourceId: "fact:promise:p1", quote: "[20/11/2026, 10:15] You: Main kal tak sample set bhej dunga", simulated: true });
  assert.equal(chips[1].reason, "I have an updated quote for you, following the ₹2,00,000 one.");
  assert.equal(chips[1].evidence?.quote, "Quoted Rs 2,00,000 for the full order");
  assert.equal(chips[2].label, "Updated details for 2,000 notebooks before term starts");
  assert.equal(chips[3].label, "You met at Delhi Stationery Expo");
  assert.equal(chips[3].reason, "We met at Delhi Stationery Expo.");
  for (const c of chips.filter((x) => x.fact)) assert.ok(c.evidence && c.evidence.quote.length > 0, `${c.id} carries its quote`);
});

test("generic chips are never preselected, carry no evidence and hold no digits, even when they are the only chips", () => {
  const chips = whyNowChips(none, TODAY);
  assert.deepEqual(chips.map((c) => c.id), ["generic:budget_close", "generic:dispatch_slot"]);
  assert.ok(chips.every((c) => !c.preselected && !c.fact && c.evidence === null));
  assert.equal(chips[0].label, "Before the financial-year budget closes in March");
  assert.equal(chips[1].label, "A dispatch slot is open this week");
  for (const g of GENERIC_CHIPS) assert.doesNotMatch(`${g.label} ${g.reason}`, /\d/);
});

test("a promise not yet due, or with no readable date, is not a chip; the quote chip then leads", () => {
  const chips = whyNowChips({ ...none, promises: [{ id: "p2", due: "2026-12-04", quote: "I will send the revised quote by Friday", simulated: false }, { id: "p3", due: "soon", quote: "x", simulated: false }], quotes: [kabirQuote] }, TODAY);
  assert.equal(chips[0].kind, "quote");
  assert.equal(chips[0].preselected, true);
  assert.equal(chips.filter((c) => c.kind === "promise").length, 0);
});

test("the quote chosen is the newest that states the deal's value; a quote without a readable amount has a plain reason", () => {
  const quotes = [
    { id: "a", quote: "Quoted Rs 1,50,000 for half the order", amountMinor: 15_000_000, at: "2026-07-10T00:00:00Z", interactionId: "a", simulated: false },
    kabirQuote,
    { id: "c", quote: "Shared the price list", amountMinor: null, at: null, interactionId: null, simulated: false },
  ];
  assert.equal(lastQuote({ quotes, dealValueMinor: 20_000_000 })?.id, "i15");
  assert.equal(lastQuote({ quotes, dealValueMinor: null })?.id, "a");
  const plain = whyNowChips({ ...none, quotes: [quotes[2]] }, TODAY);
  assert.equal(plain[0].reason, "I have an updated quote for you.");
});

test("promisedItem reads English and Hinglish promises, and names nothing for a promise without a thing to send", () => {
  assert.equal(promisedItem("I will send the revised quote by Friday"), "revised quote");
  assert.equal(promisedItem("[12/03/2026, 10:15] You: We'll share the art kit price list tomorrow."), "art kit price list");
  assert.equal(promisedItem("Main kal tak sample set bhej dunga"), "sample set");
  assert.equal(promisedItem("Friday tak revised quote bhej dunga"), "revised quote");
  assert.equal(promisedItem("Ji, details bhej raha hoon. Kal tak confirm kar dunga."), null);
  const chips = whyNowChips({ ...none, promises: [{ id: "p", due: "2026-01-01", quote: "Kal tak confirm kar dunga", simulated: false }] }, TODAY);
  assert.equal(chips[0].label, "What you promised is ready");
  assert.equal(chips[0].reason, "What I promised is ready.");
  assert.equal(specItem("looking for 40 desks"), "40 desks");
});

test("resolveReason: a chip fills the reason; typed words win; without script the chosen chip wins over the drawn text", () => {
  const chips = whyNowChips({ ...none, quotes: [kabirQuote] }, TODAY);
  const [quote, budget] = [chips[0], chips[1]];
  // With script the box follows the chip, so the typed text is the chip's reason.
  assert.deepEqual(resolveReason({ chip: budget.id, reasonNow: budget.reason, reasonDefault: quote.reason }, chips), { reason: budget.reason, chip: budget });
  // Without script the box still holds the drawn text, so the chosen chip's reason is used.
  assert.deepEqual(resolveReason({ chip: budget.id, reasonNow: quote.reason, reasonDefault: quote.reason }, chips), { reason: budget.reason, chip: budget });
  // Typed words always win, and keep the chip whose evidence backs them.
  assert.deepEqual(resolveReason({ chip: quote.id, reasonNow: " Our new term prices start next month. ", reasonDefault: quote.reason }, chips), { reason: "Our new term prices start next month.", chip: quote });
  // An empty box uses the chip; an unknown chip id is ignored.
  assert.equal(resolveReason({ chip: quote.id, reasonNow: "", reasonDefault: "" }, chips).reason, quote.reason);
  assert.deepEqual(resolveReason({ chip: "fact:made-up", reasonNow: "Hello" }, chips), { reason: "Hello", chip: null });
  assert.deepEqual(resolveReason({}, chips), { reason: "", chip: null });
});
