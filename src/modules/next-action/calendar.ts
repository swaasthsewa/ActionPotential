// Reminders as calendar events, and the first-name rule the calendar files and the morning brief share (CR-02 W2-D3, W2-D4;
// CR2-R21.2, CR2-R21.3). Pure. A file holds first names and notes only, never a phone or an email: the first name is the first
// word of the display name when it is made of letters only (a display name that is a number or an address gives none), and
// the note has anything that looks like an email address or a phone number replaced. The event's day is the day the reminder
// shows on Today: its due day, or its snooze day when later, and today for one already overdue.
import type { Reminder, ReminderKind } from "./contracts.ts";
import { addDays } from "./reminders.ts";
import { writeCalendar, type IcsEvent } from "./ics.ts";

/** Days a week file covers, today included. */
export const WEEK_DAYS = 7;
/** Longest first name kept, in characters. */
export const FIRST_NAME_MAX = 40;
export const REMOVED = "[removed]";

const NAME_WORD = /^\p{L}[\p{L}\p{M}'’.-]*$/u;
const EMAIL = /[^\s@<>()[\]"',;:]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/gu;
// A run of digits with the separators phone numbers use; replaced when it holds 7 digits or more. Commas are not separators,
// so an amount in Indian grouping ("15,00,000") stays, and a run shaped exactly like a date ("2026-12-12", "12.12.2026") stays.
const PHONE_LIKE = /\+?\d[\d\s().-]*\d/g;
const DATE_SHAPE = /^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[-.]\d{1,2}[-.]\d{2,4})$/;
export const PHONE_MIN_DIGITS = 7;

/** The first word of a display name when it is a plain name (letters, marks, apostrophes, dots, hyphens), else null. */
export function firstName(displayName: string | null | undefined): string | null {
  if (typeof displayName !== "string") return null;
  const word = displayName.normalize("NFC").trim().split(/\s+/u)[0] ?? "";
  if (word === "" || [...word].length > FIRST_NAME_MAX || !NAME_WORD.test(word)) return null;
  return word;
}

/** The note with every email address and phone-like number replaced by "[removed]"; trimmed; null when empty. */
export function scrubNote(note: string | null | undefined): string | null {
  if (typeof note !== "string") return null;
  const out = note
    .replace(EMAIL, REMOVED)
    // Anything else with an "@" between two characters (an address without a dotted domain) goes too.
    .replace(/[^\s@]+@[^\s@]+/gu, REMOVED)
    .replace(PHONE_LIKE, (m) => (!DATE_SHAPE.test(m) && (m.match(/\d/g)?.length ?? 0) >= PHONE_MIN_DIGITS ? REMOVED : m))
    .trim();
  return out === "" ? null : out;
}

/** "Call Asha", "Follow up with Asha", "Meeting with Asha", "Reminder about Asha"; "a contact" without a first name. */
export function reminderSummary(kind: ReminderKind, name: string | null): string {
  const who = name ?? "a contact";
  switch (kind) {
    case "call":
      return `Call ${who}`;
    case "meeting":
      return `Meeting with ${who}`;
    case "other":
      return `Reminder about ${who}`;
    default:
      return `Follow up with ${who}`;
  }
}

/** The day a reminder shows on Today: the later of its due day and snooze day, and never before today. */
export function calendarDay(r: Pick<Reminder, "dueOn" | "snoozedUntil">, today: string): string {
  let day = r.dueOn;
  if (r.snoozedUntil !== null && r.snoozedUntil > day) day = r.snoozedUntil;
  return day < today ? today : day;
}

/** A reminder with the person's display name, as calendar-pg-store.ts reads it. */
export interface CalendarReminder {
  reminder: Reminder;
  displayName: string | null;
}

/** The host part of a UID: the App's host name, or "actionpotential.invalid" when the base URL cannot be read. */
export function uidHost(appBaseUrl: string | null | undefined): string {
  try {
    const host = new URL(String(appBaseUrl)).hostname;
    return host === "" ? "actionpotential.invalid" : host;
  } catch {
    return "actionpotential.invalid";
  }
}

export function reminderEvent(c: CalendarReminder, opts: { today: string; at: Date; host: string }): IcsEvent {
  const r = c.reminder;
  const note = scrubNote(r.note);
  return {
    uid: `${r.id}@${opts.host}`,
    dtstamp: opts.at,
    date: calendarDay(r, opts.today),
    summary: reminderSummary(r.kind, firstName(c.displayName)),
    description: note,
  };
}

/** The open reminders that show on Today from today to the last day of the week (today + 6), by day. */
export function weekReminders(rows: readonly CalendarReminder[], today: string): CalendarReminder[] {
  const last = addDays(today, WEEK_DAYS - 1);
  return rows
    .filter((c) => c.reminder.doneAt === null && calendarDay(c.reminder, today) <= last)
    .sort((a, b) => {
      const da = calendarDay(a.reminder, today);
      const db = calendarDay(b.reminder, today);
      return da !== db ? (da < db ? -1 : 1) : a.reminder.id < b.reminder.id ? -1 : a.reminder.id > b.reminder.id ? 1 : 0;
    });
}

/** One reminder's file. */
export function reminderCalendar(c: CalendarReminder, opts: { today: string; at: Date; host: string }): string {
  return writeCalendar([reminderEvent(c, opts)], { name: "ActionPotential reminder" });
}

/** The week's file: every open reminder from today to today + 6. */
export function weekCalendar(rows: readonly CalendarReminder[], opts: { today: string; at: Date; host: string }): string {
  return writeCalendar(weekReminders(rows, opts.today).map((c) => reminderEvent(c, opts)), { name: "ActionPotential reminders" });
}
