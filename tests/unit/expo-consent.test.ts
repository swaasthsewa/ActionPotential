// CR-02 W1-E1: no silent "Not asked" saves. CR2-R12.1, AC-R3.7a, AC-R3.7b. Nothing is chosen on a new event; a save with no
// answer or with "Not asked" is stored as not asked and shows "No follow-up will be drafted. Ask now" with the visitor QR one
// tap away; the agreement stays outside the tap limit (shutter and tag, plus the age at a college fair: at most three taps).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGREEMENTS, AGREEMENT_LABELS } from "../../src/modules/capture/index.ts";
import { AGREEMENT_CHOICES, ASK_NOW, agreementHint, asksNow, rememberedAgreement, storedAgreement, tapsToSaved } from "../../src/views/expo-consent.ts";

test("the answers are the capture module's, in its order and with its labels", () => {
  assert.deepEqual(AGREEMENT_CHOICES.map((a) => a.value), [...AGREEMENTS]);
  for (const a of AGREEMENT_CHOICES) assert.equal(a.label, AGREEMENT_LABELS[a.value]);
});

test("CR2-R12.1: nothing is preselected on a new event; an answer chosen at this event before is kept", () => {
  assert.equal(rememberedAgreement(null), null);
  assert.equal(rememberedAgreement("maybe"), null);
  for (const a of AGREEMENTS) assert.equal(rememberedAgreement(a), a);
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
