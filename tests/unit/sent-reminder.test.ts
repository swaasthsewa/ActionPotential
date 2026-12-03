// CR2-R19.2 (W2-B5): "I sent it · remind me on …". The choice of 1, 3 or 7 days or a date (parseRemindChoice), the day by the
// reminders module's rule (remindDueOn: today or later, at most MAX_DAYS_AHEAD days ahead), the refusal codes and their words,
// and the form's view (sentForm: a radio group and a date input that need no script). The write through scheduleReminder is
// tested on Postgres in compose-draft-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_REMIND_DAYS,
  I_SENT_IT_LABEL,
  OUTCOME_REFUSALS,
  REMIND_DAY_CHOICES,
  REMIND_LEGEND,
  SENT_REMINDER_NOTE,
  parseRemindChoice,
  remindDaysLabel,
  remindDueOn,
  remindRefusal,
} from "../../src/modules/outcomes/index.ts";
import { MAX_DAYS_AHEAD, NOTE_MAX, REMINDER_REFUSALS, addDays } from "../../src/modules/next-action/reminders.ts";
import { outcomeErrorMessage } from "../../src/views/outcome.ts";
import { outcomeStrip, sentForm } from "../../src/views/approval-outcomes.ts";
import { checkText } from "../../scripts/check-copy.ts";

const TODAY = "2026-12-09";
const DRAFT = "0190a0b0-0000-7000-8000-000000000001";

test("the choices are 1, 3 or 7 days or a date; no choice is 3 days", () => {
  assert.deepEqual([...REMIND_DAY_CHOICES], [1, 3, 7]);
  assert.equal(DEFAULT_REMIND_DAYS, 3);
  for (const d of REMIND_DAY_CHOICES) assert.deepEqual(parseRemindChoice({ remind: String(d) }), { ok: true, choice: { days: d } });
  assert.deepEqual(parseRemindChoice({}), { ok: true, choice: { days: 3 } });
  assert.deepEqual(parseRemindChoice({ remind: " ", remindOn: "" }), { ok: true, choice: { days: 3 } });
  assert.deepEqual(parseRemindChoice({ remind: "date", remindOn: "2026-12-20" }), { ok: true, choice: { date: "2026-12-20" } });
  assert.deepEqual(parseRemindChoice({ remind: "7", remindOn: "2026-12-20" }), { ok: true, choice: { date: "2026-12-20" } }, "a filled date wins");
  assert.deepEqual(parseRemindChoice({ remind: "date" }), { ok: false, code: "remind_date_bad" });
  for (const remind of ["2", "0", "30", "seven", "3.0", "-1"]) assert.deepEqual(parseRemindChoice({ remind }), { ok: false, code: "remind_choice" }, String(remind));
});

test("the day follows the reminders module's rule: today or later, at most MAX_DAYS_AHEAD ahead, a real day", () => {
  assert.deepEqual(remindDueOn({ days: 1 }, TODAY), { ok: true, dueOn: "2026-12-10" });
  assert.deepEqual(remindDueOn({ days: 7 }, "2026-12-28"), { ok: true, dueOn: "2027-01-04" }, "across the year end");
  assert.deepEqual(remindDueOn({ date: TODAY }, TODAY), { ok: true, dueOn: TODAY }, "today is allowed");
  assert.deepEqual(remindDueOn({ date: addDays(TODAY, MAX_DAYS_AHEAD) }, TODAY), { ok: true, dueOn: addDays(TODAY, MAX_DAYS_AHEAD) });
  assert.deepEqual(remindDueOn({ date: addDays(TODAY, MAX_DAYS_AHEAD + 1) }, TODAY), { ok: false, code: "remind_date_too_far" });
  assert.deepEqual(remindDueOn({ date: "2026-12-08" }, TODAY), { ok: false, code: "remind_date_past" });
  for (const date of ["2026-02-30", "09-12-2026", "tomorrow", "2026-12-9", ""]) assert.deepEqual(remindDueOn({ date }, TODAY), { ok: false, code: "remind_date_bad" }, date);
  assert.equal(MAX_DAYS_AHEAD, 731);
});

test("a scheduleReminder refusal maps to a fixed code; every code has plain words on the desk", () => {
  assert.equal(remindRefusal("bad_date"), "remind_date_bad");
  assert.equal(remindRefusal("date_past"), "remind_date_past");
  assert.equal(remindRefusal("date_too_far"), "remind_date_too_far");
  for (const code of REMINDER_REFUSALS.filter((c) => !["bad_date", "date_past", "date_too_far"].includes(c))) assert.equal(remindRefusal(code), "remind_refused", code);
  const codes = ["remind_choice", "remind_date_bad", "remind_date_past", "remind_date_too_far", "remind_refused"] as const;
  for (const c of codes) {
    assert.equal(outcomeErrorMessage(c), OUTCOME_REFUSALS[c], "the outcome route's ?error= table carries them");
    assert.ok(OUTCOME_REFUSALS[c].endsWith(".") && !OUTCOME_REFUSALS[c].includes("!"));
  }
  assert.deepEqual(checkText("outcomes.ts", codes.map((c) => OUTCOME_REFUSALS[c]).join("\n")), []);
  assert.ok(SENT_REMINDER_NOTE.length <= NOTE_MAX);
});

test("the I sent it form: a radio group with 3 days chosen, On a date, and a date input bounded by today and two years", () => {
  const f = sentForm(DRAFT, TODAY);
  assert.equal(f.label, I_SENT_IT_LABEL);
  assert.equal(f.label, "I sent it");
  assert.equal(f.action, `/api/drafts/${DRAFT}/sent`);
  assert.equal(f.legend, REMIND_LEGEND);
  assert.deepEqual(f.choices, [
    { value: "1", label: "In 1 day", checked: false },
    { value: "3", label: "In 3 days", checked: true },
    { value: "7", label: "In 7 days", checked: false },
    { value: "date", label: "On a date", checked: false },
  ]);
  assert.deepEqual([f.date.min, f.date.max], [TODAY, addDays(TODAY, MAX_DAYS_AHEAD)]);
  assert.deepEqual([sentForm(DRAFT).date.min, sentForm(DRAFT).date.max], [null, null], "unknown today: no bounds, the server still checks");
  assert.equal(remindDaysLabel(1), "In 1 day");
  assert.deepEqual(checkText("approval-outcomes.ts", [f.legend, f.date.label, f.date.hint, ...f.choices.map((c) => c.label)].join("\n")), []);
  // The strip carries it while "sent" may be recorded, with the desk's today.
  assert.deepEqual(outcomeStrip({ draftId: DRAFT, status: "handed_over", outcome: null, deal: null, personActive: true, today: TODAY })?.sent, f);
  assert.equal(outcomeStrip({ draftId: DRAFT, status: "handed_over", outcome: "sent", deal: null, personActive: true, today: TODAY })?.sent, null);
});
