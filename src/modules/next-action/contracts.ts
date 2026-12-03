// Contract: user reminders, any number per person (CR2-R2.2, CR2-R11, CR2-P13). Implemented by zone ZD; used by ZB, ZC, ZK.
// Separate from the engine's single next action (`next_actions`, one open per person), which stays as it is. Every change
// writes an audit row. Dates are calendar days in the workspace's time zone, read through the Clock with clock_offset_days.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { NotBuilt } from "../../platform/contracts.ts";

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

export async function scheduleReminder(_input: ScheduleReminderInput, _ctx: WorkspaceContext): Promise<Reminder> {
  throw new NotBuilt("scheduleReminder", "ZD");
}

/** Open reminders, overdue first; `dueBefore` (YYYY-MM-DD, inclusive) limits to those due by then. */
export async function listReminders(_filter: { personId?: string; dueBefore?: string }, _ctx: WorkspaceContext): Promise<Reminder[]> {
  throw new NotBuilt("listReminders", "ZD");
}

export async function snooze(_id: string, _until: string, _ctx: WorkspaceContext): Promise<Reminder> {
  throw new NotBuilt("snooze", "ZD");
}

export async function done(_id: string, _ctx: WorkspaceContext): Promise<Reminder> {
  throw new NotBuilt("done", "ZD");
}
