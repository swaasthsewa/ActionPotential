// CR-02 W1-E1: no silent "Not asked" saves. CR2-R12.1, AC-R3.7a, AC-R3.7b. Nothing is chosen on a new event; a save with no
// answer or with "Not asked" is stored as not asked and shows "No follow-up will be drafted. Ask now" with the visitor QR one
// tap away; the agreement stays outside the tap limit (shutter and tag, plus the age at a college fair: at most three taps).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGREEMENTS, AGREEMENT_LABELS } from "../../src/modules/capture/index.ts";
import { readFileSync } from "node:fs";
import { AGREEMENT_CHOICES, ASK_NOW, agreementHint, asksNow, nextCaptureState, storedAgreement, tapsToSaved } from "../../src/views/expo-consent.ts";

test("the answers are the capture module's, in its order and with its labels", () => {
  assert.deepEqual(AGREEMENT_CHOICES.map((a) => a.value), [...AGREEMENTS]);
  for (const a of AGREEMENT_CHOICES) assert.equal(a.label, AGREEMENT_LABELS[a.value]);
});

// CR-02 W5-01 (CR2-R12.6): the answer chosen earlier at an event was kept as the next visitor's default (rememberedAgreement,
// tested here before); a basis belongs to one person, so every capture now starts with nothing chosen.
test("CR2-R12.6: after a save the next capture starts with no agreement, no age answer, no note and no tag", () => {
  for (const before of [...AGREEMENTS, null]) {
    assert.deepEqual(nextCaptureState(), { agreement: null, adult: null, guardianContact: "", note: "", tag: null });
    assert.equal(nextCaptureState().agreement, null, `after a ${String(before)} save`);
  }
  // With nothing chosen the next card is saved as not asked and the visitor QR is offered (CR2-R12.1 unchanged).
  assert.equal(storedAgreement(nextCaptureState().agreement, false), "not_asked");
  assert.equal(asksNow(nextCaptureState().agreement, false), true);
  assert.match(agreementHint(nextCaptureState().agreement), /^Nothing chosen:/);
});

test("CR2-R12.6: Expo Mode keeps no agreement on the phone: it only removes the old per-event key", () => {
  const src = readFileSync(new URL("../../components/expo-capture.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /setItem\(agreeKey/, "the answer is never written");
  assert.doesNotMatch(src, /getItem\(agreeKey/, "the answer is never read");
  assert.match(src, /localStorage\.removeItem\(agreeKey\)/, "devices that stored one forget it");
  assert.match(src, /nextCaptureState\(\)/, "the reset after a save uses the shared helper");
});

test("CR2-R12.1: no answer is stored as not asked and shows 'Ask now'; a minor is never asked here", () => {
  assert.equal(ASK_NOW, "No follow-up will be drafted. Ask now");
  assert.equal(storedAgreement(null, false), "not_asked");
  assert.equal(storedAgreement("card_given", false), "card_given");
  assert.equal(storedAgreement("staff_verbal", true), "not_asked", "a minor has no agreement (AC-R38.2)");
  assert.deepEqual([asksNow(null, false), asksNow("not_asked", false), asksNow("card_given", false), asksNow("staff_verbal", false)], [true, true, false, false]);
  assert.equal(asksNow(null, true), false, "a guardian is asked for a minor instead");
  assert.match(agreementHint(null), /no follow-up is drafted/);
  assert.match(agreementHint("not_asked"), /visitor QR/);
  assert.notEqual(agreementHint("card_given"), agreementHint("staff_verbal"));
});

test("AC-R3.7a: the camera to Saved takes two taps, three at a college fair; the answer and the QR are outside the count", () => {
  assert.equal(tapsToSaved(false), 2);
  assert.equal(tapsToSaved(true), 3);
});
