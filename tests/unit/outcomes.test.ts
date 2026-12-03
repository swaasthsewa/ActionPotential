// Outcome rules (task 20.2): the second-Outcome rule, the input limits and the fixed texts. CR1-R32.1, CR1-R32.3, OD-M = A.
// CR-02 W1-B1 (CR2-R9.1, CR2-P7): "I sent it" is the sent Outcome, and only sent_confirmed_at counts as sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countsAsSent,
  I_SENT_IT_LABEL,
  dueOnAfter,
  isOutcome,
  OUTCOME_NOTICES,
  OUTCOME_REFUSALS,
  OUTCOMES,
  outcomeRefusal,
  parseOutcomeInput,
  parseRupees,
  rupeesField,
  type Outcome,
} from "../../src/modules/outcomes/index.ts";
import { checkText } from "../../scripts/check-copy.ts";

test("the five Outcomes of migration 0023", () => {
  assert.deepEqual([...OUTCOMES], ["sent", "replied", "clear_no", "won", "lost"]);
  for (const o of OUTCOMES) assert.ok(isOutcome(o));
  for (const v of ["no", "Sent", "", null, undefined]) assert.ok(!isOutcome(v), String(v));
});

test("only a handed-over draft takes an Outcome", () => {
  for (const status of ["waiting", "approved", "blocked", "skipped"]) assert.equal(outcomeRefusal(status, null, "sent"), "not_handed_over", status);
  for (const o of OUTCOMES) assert.equal(outcomeRefusal("handed_over", null, o), null, o);
});

test("a second Outcome replaces only sent, and only with replied, won or lost", () => {
  const allowed = new Set(["replied", "won", "lost"]);
  for (const current of OUTCOMES) {
    for (const next of OUTCOMES) {
      const ok = current === "sent" && allowed.has(next);
      assert.equal(outcomeRefusal("handed_over", current, next), ok ? null : "already_recorded", `${current} then ${next}`);
    }
  }
});

test("parseRupees reads the value box in paise", () => {
  const cases: [unknown, number | null][] = [
    ["45000", 4_500_000],
    ["45,000", 4_500_000],
    ["4,50,000", 45_000_000],
    ["₹ 42,500.5", 4_250_050],
    ["Rs. 99.99", 9_999],
    ["INR 1", 100],
    ["  1200  ", 120_000],
    ["0", null],
    ["0.00", null],
    ["-5", null],
    ["12.345", null],
    ["1e5", null],
    ["", null],
    ["forty", null],
    [45000, null],
    [undefined, null],
    ["1000000000000", 100_000_000_000_000],
    ["1000000000001", null],
  ];
  for (const [v, want] of cases) assert.equal(parseRupees(v), want, String(v));
});

test("rupeesField prefills the value box from the quoted value", () => {
  assert.equal(rupeesField(4_500_000), "45000");
  assert.equal(rupeesField(4_250_050), "42500.50");
  assert.equal(rupeesField(4_250_005), "42500.05");
  assert.equal(rupeesField(null), "");
  assert.equal(rupeesField(0), "");
  assert.equal(parseRupees(rupeesField(4_250_050)), 4_250_050, "the prefill reads back as the same value");
});

test("parseOutcomeInput asks for a reply, a value or a reason, and limits the note", () => {
  assert.deepEqual(parseOutcomeInput("sent", {}), { ok: true, input: { note: null, valueMinor: null, lostReason: null } });
  assert.deepEqual(parseOutcomeInput("replied", { note: "  " }), { ok: false, code: "reply_needed" });
  assert.deepEqual(parseOutcomeInput("replied", { note: " Send it " }), { ok: true, input: { note: "Send it", valueMinor: null, lostReason: null } });
  assert.deepEqual(parseOutcomeInput("won", { value: "" }), { ok: false, code: "value_needed" });
  assert.deepEqual(parseOutcomeInput("won", { value: "45000", reason: "ignored" }), { ok: true, input: { note: null, valueMinor: 4_500_000, lostReason: null } });
  assert.deepEqual(parseOutcomeInput("lost", { reason: " " }), { ok: false, code: "reason_needed" });
  assert.deepEqual(parseOutcomeInput("lost", { reason: "x".repeat(501) }), { ok: false, code: "reason_too_long" });
  assert.deepEqual(parseOutcomeInput("lost", { reason: "Went with a cheaper shop", value: "100" }), { ok: true, input: { note: null, valueMinor: null, lostReason: "Went with a cheaper shop" } });
  assert.deepEqual(parseOutcomeInput("clear_no", { note: "x".repeat(2001) }), { ok: false, code: "note_too_long" });
  assert.equal(parseOutcomeInput("clear_no", { note: "x".repeat(2000) }).ok, true);
  assert.deepEqual(parseOutcomeInput("sent", { note: 42 }), { ok: true, input: { note: null, valueMinor: null, lostReason: null } }, "a non-string is no note");
});

test("dueOnAfter gives the local date in India", () => {
  // 20:00 UTC is 01:30 the next day in India.
  assert.equal(dueOnAfter(new Date("2026-03-10T20:00:00Z"), 3, 330), "2026-03-14");
  assert.equal(dueOnAfter(new Date("2026-03-10T10:00:00Z"), 3, 330), "2026-03-13");
  assert.equal(dueOnAfter(new Date("2026-03-10T20:00:00Z"), 3, 0), "2026-03-13");
});

test("the refusals and notices are fixed plain sentences", () => {
  assert.equal(OUTCOME_REFUSALS.not_handed_over, "Hand the draft over first.");
  assert.equal(OUTCOME_REFUSALS.already_recorded, "An outcome is already recorded.");
  const kinds = Object.keys(OUTCOME_NOTICES).sort();
  assert.deepEqual(kinds, [...OUTCOMES].sort() as Outcome[]);
  const all = [...Object.values(OUTCOME_REFUSALS), ...Object.values(OUTCOME_NOTICES)];
  for (const t of all) assert.ok(!t.includes("!"), t);
  assert.deepEqual(checkText("outcomes.ts", all.join("\n")), []);
});

test("CR2-P7: only sent_confirmed_at counts as sent; the button says I sent it", () => {
  assert.equal(countsAsSent({ sentConfirmedAt: "2026-12-09T06:00:00.000Z" }), true);
  for (const v of [null, undefined, ""]) assert.equal(countsAsSent({ sentConfirmedAt: v }), false, String(v));
  assert.equal(countsAsSent({}), false, "a handed-over draft read without the column is not sent");
  // CR2-R19.2 (W2-B5): the reminder's day is chosen above the button, so neither the button nor the notice names 3 days.
  assert.equal(I_SENT_IT_LABEL, "I sent it");
  assert.equal(OUTCOME_NOTICES.sent, "Recorded that you sent it, with a reminder on Today to check for their reply.");
  assert.deepEqual(checkText("outcomes.ts", `${OUTCOME_NOTICES.sent} ${I_SENT_IT_LABEL}`), []);
});
