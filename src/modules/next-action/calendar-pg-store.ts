// Postgres reads for the reminder calendar files (CR-02 W2-D3; CR2-R21.2). Reads only, inside withWorkspace (forced RLS). Only
// open reminders of active people are read: a withdrawn or erased person's name never goes into a file. The rules (which day,
// which words) are in calendar.ts.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import type { Reminder, ReminderKind } from "./contracts.ts";
import type { CalendarReminder } from "./calendar.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Most reminders one week file holds. */
export const CALENDAR_LIMIT = 500;

const SELECT =
  "SELECT r.id::text AS id, r.person_id::text AS person_id, r.due_on::text AS due_on, r.note, r.kind, r.assignee_id::text AS assignee_id, " +
  "r.snoozed_until::text AS snoozed_until, r.done_at, r.created_at, p.display_name FROM reminders r " +
  "JOIN people p ON p.id = r.person_id AND p.workspace_id = r.workspace_id " +
  "WHERE r.workspace_id = $1::uuid AND r.done_at IS NULL AND p.status = 'active' ";

function toCalendar(r: Row): CalendarReminder {
  const reminder: Reminder = {
    id: String(r.id),
    personId: String(r.person_id),
    dueOn: String(r.due_on),
    note: text(r.note),
    kind: String(r.kind) as ReminderKind,
    assigneeId: text(r.assignee_id),
    snoozedUntil: text(r.snoozed_until),
    doneAt: r.done_at === null || r.done_at === undefined ? null : iso(r.done_at),
    createdAt: iso(r.created_at),
  };
  return { reminder, displayName: text(r.display_name) };
}

/** One open reminder of an active person, or null (not found, done, another workspace, or the person is not active). */
export async function calendarReminder(client: TxClient, ws: string, id: string): Promise<CalendarReminder | null> {
  if (!UUID.test(id)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const row = rowsOf(await tx.query(`${SELECT}AND r.id = $2::uuid`, [ws, id]))[0];
    return row ? toCalendar(row) : null;
  });
}

/** Open reminders of active people whose due day or snooze day is on or before `until` (YYYY-MM-DD), earliest first. */
export async function calendarReminders(client: TxClient, ws: string, until: string): Promise<CalendarReminder[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(`${SELECT}AND greatest(r.due_on, coalesce(r.snoozed_until, r.due_on)) <= $2::date ORDER BY r.due_on, r.created_at, r.id LIMIT $3`, [
        ws,
        until,
        CALENDAR_LIMIT,
      ]),
    ).map(toCalendar),
  );
}
