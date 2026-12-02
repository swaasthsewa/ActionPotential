import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewPageView, reviewRow, type ReviewRecord } from "../../src/views/review.ts";
import { toReviewRecord } from "../../src/views/review-store.ts";

const IMP = "0190a000-0000-7000-8000-000000000001";
const rec = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
  id: "r1", importId: IMP, importSource: "whatsapp", reason: "low_confidence", detail: "The phone number may be a typo",
  fact: { kind: "phone", value: "+9198", quote: "call me on 98", confidence: "low", status: "proposed" }, ...over,
});

test("a low-confidence Fact is not treated as true and shows its Evidence and import", () => {
  const v = reviewRow(rec());
  assert.equal(v.reasonLabel, "Not sure about this detail");
  assert.deepEqual(v.fact, { label: "Phone number", value: "+9198", trusted: false, simulated: false });
  assert.equal(v.evidence, "call me on 98");
  assert.equal(v.importLabel, "WhatsApp chat");
  assert.equal(v.importHref, `/imports/${IMP}`);
});

test("a confirmed or high-confidence Fact reads as true", () => {
  assert.equal(reviewRow(rec({ fact: { kind: "name", value: "Asha", quote: null, confidence: "low", status: "confirmed" } })).fact?.trusted, true);
  assert.equal(reviewRow(rec({ fact: { kind: "name", value: "Asha", quote: null, confidence: "high", status: "proposed" } })).fact?.trusted, true);
});

test("held-back and unreadable items carry their reason and no Fact", () => {
  assert.equal(reviewRow(rec({ reason: "flagged_source", fact: null })).reasonLabel, "This item was held back");
  const u = reviewRow(rec({ reason: "extraction_refused", fact: null, importSource: null, importId: "p_x" }));
  assert.equal(u.reasonLabel, "This item could not be read");
  assert.equal(u.importHref, null);
  assert.equal(u.importLabel, "An import");
});

test("page states", () => {
  assert.equal(reviewPageView({ ok: false }).state, "error");
  const empty = reviewPageView({ ok: true, records: [] });
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "Nothing is waiting for your review");
  assert.equal(reviewPageView({ ok: true, records: [rec(), rec({ id: "r2" })] }).sentence, "2 items are waiting for your review");
});

test("the store maps a joined row, and a row with no Fact has none", () => {
  assert.equal(toReviewRecord({ id: "r", import_ref: IMP, reason: "flagged_source", detail: "d", import_source: "mbox" }).fact, null);
  const r = toReviewRecord({ id: "r", import_ref: IMP, reason: "low_confidence", detail: "d", import_source: "mbox", fact_kind: "email", fact_value: "a@b.co", fact_quote: "q", fact_confidence: "low", fact_status: "proposed" });
  assert.equal(r.fact?.value, "a@b.co");
});
