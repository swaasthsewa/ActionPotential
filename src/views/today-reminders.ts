// User reminders on Today and the reminder form for the person page (CR-02 W2-D2; CR2-R21.1, CR2-R11). Pure: no I/O, no React.
// Today lists the open reminders due today or earlier, overdue first, each with Done and Snooze (1 day, 3 days, or a chosen
// date) as plain form posts to app/api/reminders/**, and the reminders coming up in the rest of the week. Each names the person
// (display name, linked to /people/<id>), the kind and the note. The routes' logic is here too (addReminderAction,
// doneReminderAction, snoozeReminderAction): each takes the form, calls the reminder contract through `deps` (the route binds
// it with actingAs(ctx, memberId)) and answers a fixed location with ?done= or ?error= codes, mapped to fixed words here.
import { REMINDER_KINDS, type Reminder, type ReminderKind, type ScheduleReminderInput } from "../modules/next-action/contracts.ts";
import { REMINDER_REFUSAL_WORDS, REMINDER_REFUSALS, ReminderRefused, addDays, isCalendarDay, MAX_DAYS_AHEAD, NOTE_MAX, type ReminderRefusal } from "../modules/next-action/reminders.ts";
import { WEEK_DAYS } from "../modules/next-action/calendar.ts";
import { dayLabel, daysBetween } from "./day-label.ts";

export const REMINDERS_PATH = "/api/reminders";
export const WEEK_ICS_PATH = "/api/reminders/week.ics";
export const TODAY_REMINDERS_ANCHOR = "today-reminders";
export const PERSON_FORM_ANCHOR = "add-reminder";
/** Snooze choices offered as one-tap buttons, in days. */
export const SNOOZE_DAYS = [1, 3] as const;

export const KIND_LABELS: Record<ReminderKind, string> = { follow_up: "Follow up", call: "Call", meeting: "Meeting", other: "Other" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Fixed codes and words ───

export const REMINDER_DONE_CODES = ["reminder_added", "reminder_done", "reminder_snoozed"] as const;
export type ReminderDoneCode = (typeof REMINDER_DONE_CODES)[number];

export const REMINDER_DONE_WORDS: Record<ReminderDoneCode, string> = {
  reminder_added: "Reminder added. It shows on Today on its day.",
  reminder_done: "Reminder marked done.",
  reminder_snoozed: "Reminder snoozed. It shows again on the day you chose.",
};

/** `reminder_<refusal>` for each rule refusal, plus a failure that changed nothing. */
export type ReminderErrorCode = `reminder_${ReminderRefusal}` | "reminder_failed";

export const REMINDER_ERROR_WORDS: Record<ReminderErrorCode, string> = {
  ...(Object.fromEntries(REMINDER_REFUSALS.map((r) => [`reminder_${r}`, REMINDER_REFUSAL_WORDS[r]])) as Record<`reminder_${ReminderRefusal}`, string>),
  reminder_failed: "The reminder could not be saved right now. Nothing was changed. Try again in a moment.",
};

export interface ReminderNotice {
  kind: "status" | "alert";
  text: string;
}

const one = (v: string | string[] | undefined | null): string | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));

/** The notice for ?done= or ?error= after a reminder form, or null for any other code (other features' codes stay theirs). */
export function reminderNotice(query: { done?: string | string[] | null; error?: string | string[] | null }): ReminderNotice | null {
  const err = one(query.error);
  if (err && Object.hasOwn(REMINDER_ERROR_WORDS, err)) return { kind: "alert", text: REMINDER_ERROR_WORDS[err as ReminderErrorCode] };
  const done = one(query.done);
  if (done && Object.hasOwn(REMINDER_DONE_WORDS, done)) return { kind: "status", text: REMINDER_DONE_WORDS[done as ReminderDoneCode] };
  return null;
}

// ─── Where a form returns to ───

/** "/" (Today), or "/people/<uuid>" when `back` names that page exactly. Anything else is Today, so no open redirect. */
export function backPath(back: unknown): string {
  if (typeof back === "string") {
    const m = /^\/people\/([0-9a-f-]{36})$/i.exec(back);
    if (m && UUID.test(m[1] ?? "")) return `/people/${(m[1] ?? "").toLowerCase()}`;
  }
  return "/";
}

export function reminderLocation(back: string, code: { done: ReminderDoneCode } | { error: ReminderErrorCode }): string {
  const q = "done" in code ? `done=${code.done}` : `error=${code.error}`;
  return `${back}?${q}#${back === "/" ? TODAY_REMINDERS_ANCHOR : PERSON_FORM_ANCHOR}`;
}

// ─── The route actions ───

export interface FormLike {
  get(name: string): unknown;
}

export interface ReminderActionDeps {
  schedule(input: ScheduleReminderInput): Promise<Reminder>;
  done(id: string): Promise<Reminder>;
  snooze(id: string, until: string): Promise<Reminder>;
  /** Today in the workspace (YYYY-MM-DD), for the 1 and 3 day snoozes. */
  today(): Promise<string>;
  /** Logs an unexpected failure (never the note). */
  onFailure?(e: unknown): void;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

async function run(back: string, ok: ReminderDoneCode, deps: ReminderActionDeps, fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return reminderLocation(back, { done: ok });
  } catch (e) {
    if (e instanceof ReminderRefused) return reminderLocation(back, { error: `reminder_${e.code}` });
    deps.onFailure?.(e);
    return reminderLocation(back, { error: "reminder_failed" });
  }
}

/** POST /api/reminders: personId, dueOn, kind, note (optional); back. Returns the 303 location. */
export async function addReminderAction(form: FormLike, deps: ReminderActionDeps): Promise<string> {
  const back = backPath(form.get("back"));
  const kind = str(form.get("kind"));
  const note = str(form.get("note"));
  const input: ScheduleReminderInput = {
    personId: str(form.get("personId")) ?? "",
    dueOn: str(form.get("dueOn")) ?? "",
    kind: (kind ?? "") as ReminderKind,
    ...(note !== undefined && note.trim() !== "" ? { note } : {}),
  };
  return run(back, "reminder_added", deps, () => deps.schedule(input));
}

/** POST /api/reminders/[id]/done. */
export async function doneReminderAction(id: string, form: FormLike, deps: ReminderActionDeps): Promise<string> {
  return run(backPath(form.get("back")), "reminder_done", deps, () => deps.done(id));
}

/** POST /api/reminders/[id]/snooze: `days` (1 or 3) from today, or `until` (YYYY-MM-DD). */
export async function snoozeReminderAction(id: string, form: FormLike, deps: ReminderActionDeps): Promise<string> {
  const back = backPath(form.get("back"));
  return run(back, "reminder_snoozed", deps, async () => {
    const days = str(form.get("days"));
    let until = str(form.get("until"));
    if (days !== undefined && days !== "") {
      if (!SNOOZE_DAYS.map(String).includes(days)) throw new ReminderRefused("bad_date");
      until = addDays(await deps.today(), Number(days));
    }
    if (until === undefined || !isCalendarDay(until)) throw new ReminderRefused("bad_date");
    return deps.snooze(id, until);
  });
}

// ─── Today's list ───

/** A reminder with its person, as today-store.ts reads it. */
export interface TodayUserReminder {
  reminder: Reminder;
  name: string;
  /** The person withdrew consent (people.status), so Today says not to contact them. */
  withdrawn: boolean;
}

export interface TodayUserReminders {
  /** The workspace's local day the list was read against. */
  today: string;
  /** Open reminders due by the end of the week (listReminders with dueBefore today + 6), overdue first. */
  items: TodayUserReminder[];
}

export interface ReminderItemView {
  id: string;
  personId: string;
  name: string;
  href: string;
  kind: ReminderKind;
  kindLabel: string;
  /** "Call Asha Verma": the reminder's accessible name, for the hidden part of each button. */
  title: string;
  note: string | null;
  due: string;
  overdue: boolean;
  withdrawn: boolean;
  doneAction: string;
  snoozeAction: string;
  icsHref: string;
  /** The date picker's bounds: tomorrow to MAX_DAYS_AHEAD days ahead. */
  snoozeMin: string;
  snoozeMax: string;
}

export interface UserRemindersView {
  /** Due today or earlier, overdue first. */
  due: ReminderItemView[];
  /** Due later this week (tomorrow to today + 6). */
  upcoming: ReminderItemView[];
  note: string;
  weekIcsHref: string;
  /** Every reminder in the view, for the page sentence. */
  total: number;
}

/** "Due today", "Due tomorrow", "Due on 12 Dec 2026" or "Overdue since 9 Dec 2026" (the words of today.ts reminderDue). */
export function reminderDue(dueOn: string, today: string): { due: string; overdue: boolean } {
  const days = daysBetween(today, dueOn);
  if (Number.isNaN(days)) return { due: `Due on ${dayLabel(dueOn)}`, overdue: false };
  if (days < 0) return { due: `Overdue since ${dayLabel(dueOn)}`, overdue: true };
  if (days === 0) return { due: "Due today", overdue: false };
  if (days === 1) return { due: "Due tomorrow", overdue: false };
  return { due: `Due on ${dayLabel(dueOn)}`, overdue: false };
}

const cleanName = (s: string): string => s.replace(/\s+/g, " ").trim() || "Someone in your people list";

/** "Call Asha Verma": a reminder's title, as Today and the person export (CR2-R11.3) show it. */
export function titleOf(kind: ReminderKind, name: string): string {
  switch (kind) {
    case "call":
      return `Call ${name}`;
    case "meeting":
      return `Meeting with ${name}`;
    case "other":
      return `Reminder about ${name}`;
    default:
      return `Follow up with ${name}`;
  }
}

function itemView(i: TodayUserReminder, today: string): ReminderItemView {
  const r = i.reminder;
  const name = cleanName(i.name);
  const id = encodeURIComponent(r.id);
  return {
    id: r.id,
    personId: r.personId,
    name,
    href: `/people/${encodeURIComponent(r.personId)}`,
    kind: r.kind,
    kindLabel: KIND_LABELS[r.kind] ?? "Other",
    title: titleOf(r.kind, name),
    note: r.note,
    ...reminderDue(r.dueOn, today),
    withdrawn: i.withdrawn,
    doneAction: `${REMINDERS_PATH}/${id}/done`,
    snoozeAction: `${REMINDERS_PATH}/${id}/snooze`,
    icsHref: `${REMINDERS_PATH}/${id}/ics`,
    snoozeMin: addDays(today, 1),
    snoozeMax: addDays(today, MAX_DAYS_AHEAD),
  };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Today's reminder lists, or null when nothing is due this week. */
export function userRemindersView(data: TodayUserReminders | null | undefined): UserRemindersView | null {
  if (!data || !isCalendarDay(data.today)) return null;
  const last = addDays(data.today, WEEK_DAYS - 1);
  const open = data.items.filter((i) => i.reminder.doneAt === null && i.reminder.dueOn <= last);
  if (open.length === 0) return null;
  const due = open.filter((i) => i.reminder.dueOn <= data.today).map((i) => itemView(i, data.today));
  const upcoming = open.filter((i) => i.reminder.dueOn > data.today).map((i) => itemView(i, data.today));
  const overdue = due.filter((d) => d.overdue).length;
  // The overdue ones are part of the due ones, as in the morning brief ("3 reminders are due, 1 of them overdue.").
  const count = plural(due.length, "reminder is", "reminders are");
  const dueWords = overdue === 0 ? `${count} due today.` : overdue === due.length ? `${count} overdue.` : `${count} due, ${overdue} of them overdue.`;
  const note =
    due.length === 0
      ? `Nothing is due today. ${plural(upcoming.length, "reminder is", "reminders are")} coming up this week.`
      : `${dueWords} Done clears one; Snooze hides it until the day you pick.`;
  return { due, upcoming, note, weekIcsHref: WEEK_ICS_PATH, total: due.length + upcoming.length };
}

// ─── The form ───

export interface ReminderFormView {
  action: string;
  personId: string;
  back: string;
  kinds: { value: ReminderKind; label: string }[];
  /** The date field's default (tomorrow) and bounds; null when today could not be read (the route still checks). */
  dueDefault: string | null;
  dueMin: string | null;
  dueMax: string | null;
  noteMax: number;
  /** "Add a reminder for Asha" when the name is known. */
  heading: string;
}

export function reminderFormView(input: { personId: string; personName?: string | null; today?: string | null }): ReminderFormView {
  const today = input.today && isCalendarDay(input.today) ? input.today : null;
  const name = typeof input.personName === "string" ? input.personName.replace(/\s+/g, " ").trim() : "";
  return {
    action: REMINDERS_PATH,
    personId: input.personId,
    back: backPath(`/people/${input.personId}`),
    kinds: REMINDER_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] })),
    dueDefault: today ? addDays(today, 1) : null,
    dueMin: today,
    dueMax: today ? addDays(today, MAX_DAYS_AHEAD) : null,
    noteMax: NOTE_MAX,
    heading: name ? `Add a reminder for ${name}` : "Add a reminder",
  };
}
