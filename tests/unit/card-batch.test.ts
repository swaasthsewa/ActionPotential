// Card batch upload, the rules and the page models (CR-02 W2-E6; CR2-R22.1, CR2-R22.2; original AC-R4.1, AC-R4.2a, AC-R4.2b,
// AC-R4.8). Pure: src/modules/cards/batch.ts, batch-words.ts, batch-site.ts (the real prompts' budgets), src/views/event-cards.ts
// and event-cards-http.ts. The store is covered by tests/unit/card-batches-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BATCH_TAG,
  batchAgreement,
  batchClientId,
  batchEstimate,
  batchIndexOf,
  cardReadMode,
  cardTokens,
  estimateBasis,
  freeIndexes,
} from "../../src/modules/cards/batch.ts";
import { CARD_GIVEN_LABEL, estimateWords, MAX_BATCH_CARDS, microsFor, microsText, parseCardCount, perCardUnits, SAMPLE_BATCH_CARDS } from "../../src/modules/cards/batch-words.ts";
import { siteCardTokens } from "../../src/modules/cards/batch-site.ts";
import { BATCH_ERRORS, batchCardView, batchFlash, batchListView, batchPageView, batchSentence, batchState, storedEstimateWords, uploadPath } from "../../src/views/event-cards.ts";
import { refuse, done } from "../../src/views/event-cards-http.ts";
import { SYNC_MESSAGES } from "../../src/modules/capture/index.ts";
import { HEIC_REFUSED } from "../../src/views/heic.ts";
import type { CardBatch } from "../../src/modules/cards/batch-pg.ts";

const DAY = "2026-12-03";
const LIVE_RATES = { inputPer1kInr: 0.25, outputPer1kInr: 1 };
const tokens = { inputTokens: 4000, outputTokens: 0 };

test("CR2-R22.1: one card's tokens are the budgets of card_read and card_extract, with the readers' reserves as the fallback", () => {
  assert.deepEqual(cardTokens({ maxInputTokens: 2500 }, { maxInputTokens: 1500 }), { inputTokens: 4000, outputTokens: 0 });
  assert.deepEqual(cardTokens({ maxInputTokens: 100, maxOutputTokens: 50 }, { maxInputTokens: 10, maxOutputTokens: 5 }), { inputTokens: 110, outputTokens: 55 });
  assert.deepEqual(cardTokens(null, null), { inputTokens: 4000, outputTokens: 0 });
  assert.deepEqual(cardTokens({ maxInputTokens: -1 }, { maxInputTokens: 1.5 }), { inputTokens: 4000, outputTokens: 0 }, "a broken budget reads as the reserve");
  // The shipped prompts: card_read 2,500 and card_extract 1,500 input tokens, and 1,000 and 600 output tokens (CR-02 W3-L4).
  assert.deepEqual(siteCardTokens(), { inputTokens: 4000, outputTokens: 1600 });
});

test("CR2-R22.1, AC-R4.2a: the estimate is cards x the token budget x the configured rate, exact and rounded half up once per batch", () => {
  const basis = estimateBasis({ tokens, rates: LIVE_RATES, mode: "live", day: DAY });
  // 4,000 tokens x ₹0.25 per 1,000 = ₹1 a card = 1,000,000 micros.
  assert.deepEqual(basis, { mode: "live", rateMissing: false, unitsPerCard: 4000 * 2500 });
  assert.equal(batchEstimate(1, basis).micros, 1_000_000);
  const full = batchEstimate(MAX_BATCH_CARDS, basis);
  assert.deepEqual({ micros: full.micros, simulated: full.simulated, cards: full.cards }, { micros: 200_000_000, simulated: false, cards: 200 });
  assert.equal(microsText(full.micros), "₹200");
  // A rate of ₹0.0003 per 1,000 tokens: 4,000 x 3 / 10 = 1,200 micros a card; 7 cards = 8,400 micros, under a paisa.
  const tiny = estimateBasis({ tokens, rates: { inputPer1kInr: 0.0003, outputPer1kInr: 0 }, mode: "live", day: DAY });
  assert.equal(batchEstimate(7, tiny).micros, 8_400);
  assert.equal(microsText(8_400), "less than ₹0.01");
  // Output tokens are priced at the output rate.
  const both = estimateBasis({ tokens: { inputTokens: 1000, outputTokens: 1000 }, rates: LIVE_RATES, mode: "live", day: DAY });
  assert.equal(batchEstimate(3, both).micros, 3 * (250_000 + 1_000_000));
  // microsFor rounds half up once: 3 x 5 units = 15 units = 1.5 micros -> 2.
  assert.equal(microsFor(3, 5), 2);
  assert.equal(perCardUnits({ inputTokens: 2, outputTokens: 3 }, 10, 100), 320);
  assert.throws(() => batchEstimate(0, basis), RangeError);
  assert.throws(() => batchEstimate(MAX_BATCH_CARDS + 1, basis), RangeError);
});

test("AC-R4.2b: in Sandbox_Mode or with the Simulator the estimate is zero, simulated, and the words say why", () => {
  assert.equal(cardReadMode({ sandboxMode: true, aiMode: "live" }), "sandbox");
  assert.equal(cardReadMode({ sandboxMode: false, aiMode: "simulator" }), "simulator");
  assert.equal(cardReadMode({ sandboxMode: false, aiMode: "live" }), "live");
  for (const mode of ["sandbox", "simulator"] as const) {
    const basis = estimateBasis({ tokens, rates: LIVE_RATES, mode, day: DAY });
    assert.deepEqual(basis, { mode, rateMissing: false, unitsPerCard: 0 });
    const e = batchEstimate(12, basis);
    assert.equal(e.micros, 0);
    assert.equal(e.simulated, true);
  }
  assert.equal(estimateWords(12, { mode: "sandbox", rateMissing: false, unitsPerCard: 0 }), "Estimated AI cost for 12 cards: ₹0. Sandbox mode is on, so the Simulator reads these cards and no AI is paid for.");
  assert.equal(estimateWords(1, { mode: "simulator", rateMissing: false, unitsPerCard: 0 }), "Estimated AI cost for 1 card: ₹0. AI is not live on this site, so the Simulator reads these cards and no AI is paid for.");
  assert.equal(
    estimateWords(12, estimateBasis({ tokens, rates: LIVE_RATES, mode: "live", day: DAY })),
    "Estimated AI cost for 12 cards: up to ₹12 (about ₹1 a card), from each card's token budget at the configured rate.",
  );
  // No rate configured on a live site: never a quiet ₹0.
  const none = estimateBasis({ tokens, rates: { inputPer1kInr: 0, outputPer1kInr: 0 }, mode: "live", day: DAY });
  assert.equal(none.rateMissing, true);
  assert.match(estimateWords(5, none), /not known\. No AI cost rate is set on this site/);
});

test("microsText: rupees to the paisa with Indian grouping", () => {
  assert.equal(microsText(0), "₹0");
  assert.equal(microsText(9_999), "less than ₹0.01");
  assert.equal(microsText(10_000), "₹0.01");
  assert.equal(microsText(2_505_000), "₹2.51");
  assert.equal(microsText(123_456_780_000), "₹1,23,456.78");
  assert.throws(() => microsText(-1), RangeError);
});

test("AC-R4.1: a batch is 1 to 200 cards; the client ids keep a repeat of the same card idempotent", () => {
  assert.equal(parseCardCount("12"), 12);
  assert.equal(parseCardCount(" 200 "), 200);
  assert.equal(parseCardCount(1), 1);
  for (const bad of ["0", "201", "-3", "1.5", "12a", "", null, undefined, "1000"]) assert.equal(parseCardCount(bad), null, String(bad));
  const id = "0192f3a4-5b6c-7d8e-9f01-23456789abcd";
  const cid = batchClientId(id, 7);
  assert.equal(cid, "cb-0192f3a45b6c7d8e9f0123456789abcd-7");
  assert.ok(cid && cid.length >= 8 && cid.length <= 64 && /^[A-Za-z0-9_-]+$/.test(cid), "fits captures.client_capture_id");
  assert.equal(batchIndexOf(cid ?? ""), 7);
  assert.equal(batchClientId(id, 199)?.endsWith("-199"), true);
  assert.equal(batchClientId(id, 200), null);
  assert.equal(batchClientId(id, -1), null);
  assert.equal(batchClientId("not-a-uuid", 0), null);
  assert.equal(batchIndexOf("abcdefgh12345678"), null, "an Expo Mode client id is not a batch card");
  assert.deepEqual(freeIndexes(5, [0, 2], 2), [1, 3]);
  assert.deepEqual(freeIndexes(3, [0, 1, 2], 2), []);
  assert.deepEqual(freeIndexes(12, [], 5), [0, 1, 2, 3, 4]);
  assert.equal(SAMPLE_BATCH_CARDS, 12);
  assert.equal(BATCH_TAG, "warm");
});

test("AC-R4.8: card_given only when the member ticks it; otherwise not_asked", () => {
  assert.equal(batchAgreement(true), "card_given");
  assert.equal(batchAgreement(false), "not_asked");
  assert.equal(CARD_GIVEN_LABEL, "These people gave me their cards for a follow-up");
});

const batch = (over: Partial<CardBatch> = {}): CardBatch => ({
  id: "0192f3a4-5b6c-7d8e-9f01-23456789abcd",
  eventId: "0192f3a4-0000-7000-8000-000000000001",
  eventName: "Delhi Stationery Expo",
  count: 12,
  estimateMicros: 0,
  simulated: true,
  source: "upload",
  cardGiven: false,
  confirmedAt: null,
  createdBy: "m1",
  createdAt: "2026-12-03T10:15:00.000Z",
  uploaded: 0,
  ...over,
});

test("the batch page: confirm first, then the upload progress, then done; fixed words only", () => {
  assert.equal(batchState(batch()), "confirm");
  assert.equal(batchSentence(batch()), "12 cards: confirm the estimate before any card is read");
  assert.equal(batchSentence(batch({ source: "sample" })), "12 cards ready: confirm the estimate to read them");
  assert.equal(batchState(batch({ confirmedAt: "2026-12-03T10:16:00.000Z", uploaded: 3 })), "upload");
  assert.equal(batchSentence(batch({ confirmedAt: "2026-12-03T10:16:00.000Z", uploaded: 3 })), "3 of 12 cards uploaded");
  assert.equal(batchSentence(batch({ confirmedAt: "x", uploaded: 12 })), "All 12 cards uploaded");

  assert.match(storedEstimateWords(batch(), "sandbox"), /₹0\. Sandbox mode is on/);
  assert.match(storedEstimateWords(batch(), "live"), /₹0\. The Simulator read cards on this site when this batch was made/);
  assert.equal(storedEstimateWords(batch({ simulated: false, estimateMicros: 12_000_000 }), "live"), "Estimated AI cost for 12 cards: up to ₹12, from each card's token budget at the configured rate.");
  assert.match(storedEstimateWords(batch({ simulated: false, estimateMicros: 0 }), "live"), /not known/);

  const v = batchPageView(batch(), [], "sandbox");
  assert.equal(v.state, "confirm");
  assert.equal(v.confirmAction, "/api/events/0192f3a4-0000-7000-8000-000000000001/cards/0192f3a4-5b6c-7d8e-9f01-23456789abcd/confirm");
  assert.equal(v.uploadAction, uploadPath(batch().eventId, batch().id));
  assert.equal(v.uploadAction, "/api/captures?batch=0192f3a4-5b6c-7d8e-9f01-23456789abcd&event=0192f3a4-0000-7000-8000-000000000001");
  assert.equal(v.basisLine, "Nothing has been read yet.");
  assert.match(batchPageView(batch({ confirmedAt: "x" }), [], "sandbox").basisLine, /No basis is recorded/);
  assert.match(batchPageView(batch({ confirmedAt: "x", cardGiven: true }), [], "sandbox").basisLine, /gave you their cards for a follow-up/);

  const cards = [
    { id: "c1", index: 0, status: "synced", personId: null, fields: {}, simulated: false, reviewedAt: null },
    { id: "c2", index: 1, status: "done", personId: "p", fields: { name: "Kavya Reddy" }, simulated: true, reviewedAt: null },
    { id: "c3", index: 2, status: "done", personId: "p", fields: { name: "Arjun Nair" }, simulated: true, reviewedAt: "2026-12-03T11:00:00Z" },
    { id: "c4", index: 3, status: "unreadable", personId: null, fields: { review: "no_name" }, simulated: true, reviewedAt: null },
    { id: "c5", index: 4, status: "failed", personId: null, fields: { reason: "The card reader did not answer." }, simulated: false, reviewedAt: null },
  ];
  assert.deepEqual(
    cards.map((c) => batchCardView(c)).map((c) => [c.label, c.status, c.href]),
    [
      ["Card 1", "Waiting to be read", "/captures/c1"],
      ["Card 2: Kavya Reddy", "Read: waiting for your review", "/captures/c2"],
      ["Card 3: Arjun Nair", "Confirmed", "/captures/c3"],
      ["Card 4", "No name could be read: review this card", "/captures/c4"],
      ["Card 5", "The card reader did not answer.", "/captures/c5"],
    ],
  );
  assert.equal(batchPageView(batch({ confirmedAt: "x", uploaded: 5 }), cards, "sandbox").waiting, 1);

  const list = batchListView([batch({ source: "sample", cardGiven: true })]);
  assert.equal(list[0]?.href, "/events/0192f3a4-0000-7000-8000-000000000001/cards/0192f3a4-5b6c-7d8e-9f01-23456789abcd");
  assert.match(list[0]?.detail ?? "", /^Sample cards\. Started 2026-12-03 10:15 UTC\. Marked as cards given/);
});

test("the batch flash maps only fixed codes, and a photo is refused with Expo Mode's words", () => {
  assert.equal(batchFlash("count", undefined)?.text, BATCH_ERRORS.count);
  assert.equal(batchFlash(undefined, "confirmed")?.tone, "done");
  assert.equal(batchFlash("<script>", undefined), null);
  assert.equal(batchFlash("constructor", undefined), null, "no inherited key reads as a code");
  assert.equal(batchFlash(undefined, "toString"), null);
  assert.equal(BATCH_ERRORS.heic, SYNC_MESSAGES.heic);
  assert.equal(BATCH_ERRORS.not_image, SYNC_MESSAGES.not_image);
  assert.equal(BATCH_ERRORS.image_too_large, SYNC_MESSAGES.image_too_large);
  assert.match(HEIC_REFUSED, /JPEG/, "the island's HEIC refusal is Expo Mode's");
});

test("the routes answer the island with JSON and a form with 303 and a fixed code", async () => {
  const island = new Request("https://ap.test/x", { method: "POST", headers: { Accept: "application/json" } });
  const form = new Request("https://ap.test/x", { method: "POST" });
  const a = refuse(island, "/events/e/cards", "count");
  assert.equal(a.status, 422);
  assert.deepEqual(await a.json(), { ok: false, code: "count", message: BATCH_ERRORS.count });
  const b = refuse(form, "/events/e/cards", "count");
  assert.equal(b.status, 303);
  assert.equal(b.headers.get("location"), "/events/e/cards?error=count");
  assert.equal(b.headers.get("cache-control"), "no-store");
  const c = done(form, "/events/e/cards/b", "confirmed");
  assert.equal(c.headers.get("location"), "/events/e/cards/b?done=confirmed");
  const d = done(island, "/events/e/cards/b", null, { batchId: "b" });
  assert.deepEqual(await d.json(), { ok: true, location: "/events/e/cards/b", batchId: "b" });
});
