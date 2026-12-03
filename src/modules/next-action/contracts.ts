// Contract: user reminders, any number per person (CR2-R2.2, CR2-R11, CR2-P13). Implemented by zone ZD; used by ZB, ZC, ZK.
// Separate from the engine's single next action (`next_actions`, one open per person), which stays as it is. Every change
// writes an audit row. Dates are calendar days in the workspace's time zone, read through the Clock with clock_offset_days.
// Built in W1-D1: the rules are in reminders.ts and the Postgres store in reminders-pg-store.ts. A process wires the service once
// with configureReminders; a caller names who acts with actingAs(ctx, memberId). Refusals throw ReminderRefused with a fixed code.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { reminderService } from "./reminders.ts";

export const REMINDER_KINDS = ["follow_up", "call", "meeting", "other"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export interface Reminder {
  id: string;
  personId: string;
  /** YYYY-MM-DD. */
  dueOn: string;
  note: string | null;
  kind: ReminderKind;
  assigneeId: string | null;
  /** YYYY-MM-DD, or null when not snoozed. */
  snoozedUntil: string | null;
  doneAt: string | null;
  createdAt: string;
}

export interface ScheduleReminderInput {
  personId: string;
  dueOn: string;
  note?: string;
  kind: ReminderKind;
  assigneeId?: string;
}

export async function scheduleReminder(input: ScheduleReminderInput, ctx: WorkspaceContext): Promise<Reminder> {
  return (await reminderService()).schedule(input, ctx);
}

/** Open reminders, overdue first; `dueBefore` (YYYY-MM-DD, inclusive) limits to those due by then. */
export async function listReminders(filter: { personId?: string; dueBefore?: string }, ctx: WorkspaceContext): Promise<Reminder[]> {
  return (await reminderService()).list(filter, ctx);
}

/** Hides an open reminder until `until` (YYYY-MM-DD, after today); it shows again on that day. */
export async function snooze(id: string, until: string, ctx: WorkspaceContext): Promise<Reminder> {
  return (await reminderService()).snooze(id, until, ctx);
}

/** Marks a reminder done at the Clock's time; a reminder already done is returned as it is. */
export async function done(id: string, ctx: WorkspaceContext): Promise<Reminder> {
  return (await reminderService()).done(id, ctx);
}

export { actingAs, ReminderRefused, REMINDER_REFUSAL_WORDS, REMINDER_REFUSALS, type ReminderRefusal } from "./reminders.ts";
