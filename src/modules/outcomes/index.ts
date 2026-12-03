// Outcome loop rules (CR1-R32.1, CR1-R32.3, CR1-R32.5, OD-M = A). Pure: no I/O.
// After a Draft is handed over the user records what happened: sent, replied, clear_no, won or lost. recordOutcome
// (pg-store.ts) writes it; this module holds the rule for a second Outcome, the input limits, and every fixed text.
// CR2-R9.1, CR2-R9.2, CR2-P7 (W1-B1, D6 = A): "sent" is the user's "I sent it". It alone sets drafts.sent_confirmed_at, and a
// draft counts as sent only from that column; a hand-over only opened the user's own WhatsApp or mail app.
// CR2-R19.2 (W2-B5): "I sent it" asks when to remind: 1, 3 or 7 days or a date. The day rules are the reminders module's.
import { addDays, isCalendarDay, MAX_DAYS_AHEAD } from "../next-action/reminders.ts";

export const OUTCOMES = ["sent", "replied", "clear_no", "won", "lost"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const isOutcome = (v: unknown): v is Outcome => typeof v === "string" && (OUTCOMES as readonly string[]).includes(v);

export const MAX_NOTE_CHARS = 2000;
export const MAX_LOST_REASON_CHARS = 500;
/**
 * CR2-R19.2 (W2-B5): "I sent it · remind me on …" offers these day counts or a chosen date (the fixed 3 days of D4 is gone).
 * The middle one is chosen to start with, and is what a "sent" without a choice gets (the outcome route's "sent").
 */
export const REMIND_DAY_CHOICES = [1, 3, 7] as const;
export type RemindDays = (typeof REMIND_DAY_CHOICES)[number];
export const DEFAULT_REMIND_DAYS: RemindDays = 3;
/** CR2-R9.1: the button that confirms the user sent the message from their own app; the reminder choice sits above it. */
export const I_SENT_IT_LABEL = "I sent it";
/** The legend of the reminder choice on the "I sent it" form. */
export const REMIND_LEGEND = "Remind me to check for their reply";
/**
 * The note of the Reminder "I sent it" creates through scheduleReminder (src/modules/next-action/contracts.ts). It is also the
 * key the desk reads that reminder back by, and a later replied, won or lost marks it done.
 */
export const SENT_REMINDER_NOTE = "Check whether they replied to the message you sent.";
/**
 * The reason on the engine's next action a "sent" Outcome still writes (due on the chosen day). A later replied, won or lost
 * closes that action. Kept word for word as before W2-B5: it is the key Today's reminders query and stored rows match on, and
 * it is not shown on any page.
 */
export const SENT_REMINDER_REASON = "You sent the message 3 days ago. Check whether they replied.";
/** Largest value accepted, in rupees (₹1,00,000 crore), so a typing slip cannot store an absurd number. */
export const MAX_VALUE_RUPEES = 1_000_000_000_000;

/** Why an Outcome is refused. The keys are the `?error=` codes of the outcome route; the text is shown as is. */
export const OUTCOME_REFUSALS = {
  not_found: "That draft could not be found.",
  bad_outcome: "Choose what happened.",
  not_handed_over: "Hand the draft over first.",
  already_recorded: "An outcome is already recorded.",
  no_open_deal: "There is no open deal for this person, so it cannot be marked won or lost.",
  reply_needed: "Paste their reply first.",
  note_too_long: `Keep the note under ${MAX_NOTE_CHARS} characters.`,
  value_needed: "Enter the deal value in rupees, for example 45000.",
  reason_needed: "Say why the deal was lost.",
  reason_too_long: `Keep the reason under ${MAX_LOST_REASON_CHARS} characters.`,
  // CR2-R19.2: the reminder of "I sent it" (the reminders module's rule: today or later, at most MAX_DAYS_AHEAD days ahead).
  remind_choice: "Choose when to be reminded: in 1, 3 or 7 days, or on a date.",
  remind_date_bad: "Choose a date for the reminder, or pick 1, 3 or 7 days.",
  remind_date_past: "Choose today or a later date for the reminder.",
  remind_date_too_far: "Choose a reminder date within the next two years.",
  remind_refused: "The reminder could not be set for this person, so nothing was recorded.",
} as const;
export type OutcomeRefusal = keyof typeof OUTCOME_REFUSALS;

/** What changed, in plain words, for the confirmation after an Outcome is recorded. */
export const OUTCOME_NOTICES: Record<Outcome, string> = {
  sent: "Recorded that you sent it, with a reminder on Today to check for their reply.",
  replied: "Their reply was added to their timeline.",
  clear_no: "Recorded their clear no. This deal will not be offered for revival.",
  won: "Marked the deal as won. It left the revival queue.",
  lost: "Marked the deal as lost. It left the revival queue.",
};

/**
 * A second Outcome on the same Draft. Only "sent" may be followed, and only by replied, won or lost (it replaces "sent");
 * anything else keeps the first Outcome. Null when `next` may be recorded.
 */
export function outcomeRefusal(draftStatus: string, current: Outcome | null, next: Outcome): "not_handed_over" | "already_recorded" | null {
  if (draftStatus !== "handed_over") return "not_handed_over";
  if (current === null) return null;
  if (current === "sent" && (next === "replied" || next === "won" || next === "lost")) return null;
  return "already_recorded";
}

export interface OutcomeInput {
  /** The pasted reply (replied), the words of the no (clear_no), or the user's note. Trimmed; null when empty. */
  note: string | null;
  /** Won: the value the user confirmed, in paise. */
  valueMinor: number | null;
  /** Lost: the user's reason. */
  lostReason: string | null;
}

/** Raw form values. Absent fields are undefined. */
export interface OutcomeFields {
  note?: unknown;
  value?: unknown;
  reason?: unknown;
  /** sent: "1", "3" or "7" (days), or "date" with `remindOn`. */
  remind?: unknown;
  /** sent: the chosen reminder day, YYYY-MM-DD (the date input). */
  remindOn?: unknown;
}

// ---- "I sent it · remind me on …" (CR2-R19.2, W2-B5) ----

export type RemindChoice = { days: RemindDays } | { date: string };

/**
 * The reminder choice of the "I sent it" form. A filled date wins, so a user who typed a date without ticking "On a date" gets
 * that date (the form needs no script); "date" with no date is refused. No choice at all is DEFAULT_REMIND_DAYS.
 */
export function parseRemindChoice(f: Pick<OutcomeFields, "remind" | "remindOn">): { ok: true; choice: RemindChoice } | { ok: false; code: "remind_choice" | "remind_date_bad" } {
  const remind = text(f.remind);
  const on = text(f.remindOn);
  if (on !== "") return { ok: true, choice: { date: on } };
  if (remind === "date") return { ok: false, code: "remind_date_bad" };
  if (remind === "") return { ok: true, choice: { days: DEFAULT_REMIND_DAYS } };
  const days = (REMIND_DAY_CHOICES as readonly number[]).find((d) => String(d) === remind);
  return days === undefined ? { ok: false, code: "remind_choice" } : { ok: true, choice: { days: days as RemindDays } };
}

/** The reminder's day for a choice, by the reminders module's rule: a real day, today or later, at most MAX_DAYS_AHEAD ahead. */
export function remindDueOn(choice: RemindChoice, today: string): { ok: true; dueOn: string } | { ok: false; code: "remind_date_bad" | "remind_date_past" | "remind_date_too_far" } {
  if ("days" in choice) return { ok: true, dueOn: addDays(today, choice.days) };
  if (!isCalendarDay(choice.date)) return { ok: false, code: "remind_date_bad" };
  if (choice.date < today) return { ok: false, code: "remind_date_past" };
  if (choice.date > addDays(today, MAX_DAYS_AHEAD)) return { ok: false, code: "remind_date_too_far" };
  return { ok: true, dueOn: choice.date };
}

/** The outcome refusal for a ReminderRefused code from scheduleReminder. */
export function remindRefusal(code: string): OutcomeRefusal {
  if (code === "bad_date") return "remind_date_bad";
  if (code === "date_past") return "remind_date_past";
  if (code === "date_too_far") return "remind_date_too_far";
  return "remind_refused";
}

/** "In 1 day", "In 3 days", "In 7 days". */
export const remindDaysLabel = (days: number): string => (days === 1 ? "In 1 day" : `In ${days} days`);

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/**
 * Rupees as typed into the value box, in paise: digits with optional thousands commas, up to two decimals, an optional ₹, Rs or
 * INR in front. Null for anything else, for zero, and above MAX_VALUE_RUPEES.
 */
export function parseRupees(v: unknown): number | null {
  const s = text(v).replace(/^(₹|rs\.?|inr)\s*/i, "").replace(/,/g, "");
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const rupees = Number(m[1]);
  if (rupees > MAX_VALUE_RUPEES) return null;
  const paise = rupees * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return paise > 0 ? paise : null;
}

/** The value box's prefill from the quoted value (paise): "45000" or "45000.50"; empty when nothing was quoted. */
export function rupeesField(valueMinor: number | null): string {
  if (valueMinor === null || !Number.isFinite(valueMinor) || valueMinor <= 0) return "";
  const r = Math.floor(valueMinor / 100);
  const p = Math.round(valueMinor % 100);
  return p === 0 ? String(r) : `${r}.${String(p).padStart(2, "0")}`;
}

/**
 * CR2-P7: true only when the user confirmed with "I sent it" (sent_confirmed_at). A handed-over draft, or one with a reply, won
 * or lost recorded without that confirmation, is not counted as sent.
 */
export function countsAsSent(d: { sentConfirmedAt?: string | null }): boolean {
  return typeof d.sentConfirmedAt === "string" && d.sentConfirmedAt !== "";
}

/** Checks the fields an Outcome needs: a reply for replied, a value for won, a reason for lost; every note within its limit. */
export function parseOutcomeInput(outcome: Outcome, f: OutcomeFields): { ok: true; input: OutcomeInput } | { ok: false; code: OutcomeRefusal } {
  const note = text(f.note);
  if (note.length > MAX_NOTE_CHARS) return { ok: false, code: "note_too_long" };
  if (outcome === "replied" && note === "") return { ok: false, code: "reply_needed" };
  let valueMinor: number | null = null;
  if (outcome === "won") {
    valueMinor = parseRupees(f.value);
    if (valueMinor === null) return { ok: false, code: "value_needed" };
  }
  let lostReason: string | null = null;
  if (outcome === "lost") {
    lostReason = text(f.reason);
    if (lostReason === "") return { ok: false, code: "reason_needed" };
    if (lostReason.length > MAX_LOST_REASON_CHARS) return { ok: false, code: "reason_too_long" };
  }
  return { ok: true, input: { note: note === "" ? null : note, valueMinor, lostReason } };
}

/** The local calendar date (YYYY-MM-DD) `days` after `at`, at a UTC offset in minutes. */
export function dueOnAfter(at: Date, days: number, offsetMinutes: number): string {
  return new Date(at.getTime() + days * 86_400_000 + offsetMinutes * 60_000).toISOString().slice(0, 10);
}
