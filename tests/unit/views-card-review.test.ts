// Card review view-model. AC-R4.4, AC-R4.5, AC-R34.13
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBatchReview, buildCardReview, LOW_CONFIDENCE } from "../../src/views/card-review.ts";
import type { CardField, CardOutcome, ExtractedCard } from "../../src/modules/cards/index.ts";

const box = (n: number) => ({ x: 0, y: n * 0.2, width: 1, height: 0.2 });
const f = (value: string, confidence: number, n: number): CardField => ({ value, confidence, regionId: `r${n}`, box: box(n) });

const CARD: ExtractedCard = {
  cardId: "c1",
  name: f("Priya Nair", 0.97, 0),
  title: null,
  organisation: f("Lakshmi Schools", 0.92, 1),
  phones: [f("+91 98765 43210", 0.95, 2), f("+91 98765 00000", 0.4, 3)],
  emails: [f("priya@lakshmischools.example", 0.93, 2)],
  website: null,
  address: null,
  other: [{ text: "Stall 14", regionId: "r4", box: box(4) }],
};

test("rows follow reading order and skip missing fields", () => {
  const v = buildCardReview(CARD, "/img/c1.jpg");
  assert.deepEqual(v.rows.map((r) => r.id), ["name:0", "organisation:0", "phone:0", "phone:1", "email:0"]);
  assert.deepEqual(v.rows.map((r) => r.label), ["Name", "Organisation", "Phone number", "Phone number", "Email address"]);
  assert.equal(v.image.src, "/img/c1.jpg");
  assert.equal(v.image.alt, "The business card photo");
});

test("no focus means no highlight", () => {
  const v = buildCardReview(CARD, "/img/c1.jpg");
  assert.equal(v.image.highlight, null);
  assert.ok(v.rows.every((r) => !r.focused));
});

test("the focused field highlights its source region (AC-R34.13)", () => {
  const v = buildCardReview(CARD, "/img/c1.jpg", "phone:1");
  assert.deepEqual(v.image.highlight, { regionId: "r3", box: box(3) });
  assert.deepEqual(v.rows.filter((r) => r.focused).map((r) => r.id), ["phone:1"]);
});

test("focus on other text highlights its region", () => {
  const v = buildCardReview(CARD, "/img/c1.jpg", "other:0");
  assert.deepEqual(v.image.highlight, { regionId: "r4", box: box(4) });
  assert.equal(v.otherText[0]?.focused, true);
});

test("an unknown focus id highlights nothing", () => {
  assert.equal(buildCardReview(CARD, "/img/c1.jpg", "fax:0").image.highlight, null);
});

test("low confidence rows are marked and the percent is rounded", () => {
  const v = buildCardReview(CARD, "/img/c1.jpg");
  const p1 = v.rows.find((r) => r.id === "phone:1")!;
  assert.equal(p1.needsCheck, true);
  assert.equal(p1.confidencePercent, 40);
  assert.equal(v.rows.find((r) => r.id === "name:0")!.needsCheck, false);
  assert.equal(LOW_CONFIDENCE, 0.7);
});

test("a batch lists problem cards and still shows the good ones (AC-R4.5)", () => {
  const outcomes: CardOutcome[] = [
    { cardId: "a", status: "unreadable" },
    { cardId: "b", status: "not_a_card" },
    { cardId: "c1", status: "extracted", card: CARD },
    { cardId: "d", status: "failed", code: "provider" },
  ];
  const v = buildBatchReview(outcomes, (id) => `/img/${id}.jpg`);
  assert.equal(v.sentence, "1 of 4 cards ready to review. 3 could not be read.");
  assert.deepEqual(v.cards.map((c) => [c.cardId, c.image.src]), [["c1", "/img/c1.jpg"]]);
  assert.deepEqual(v.problems.map((p) => p.cardId), ["a", "b", "d"]);
  assert.match(v.problems[1]!.sentence, /does not look like a business card/);
});

test("batch sentences for none and all good", () => {
  assert.equal(buildBatchReview([], () => "").sentence, "No cards to review.");
  assert.equal(buildBatchReview([{ cardId: "c1", status: "extracted", card: CARD }], () => "x").sentence, "1 card ready to review.");
});
