// Postgres ReminderStore (CR-02 W1-D1; CR2-R11.1, CR2-R11.2; migration 0037). Every query runs inside withWorkspace, so forced
// RLS scopes it to the workspace, and each change writes its audit row (reminderAudit: the note only as has_note and its length)
// in the same transaction. Build `client` with createPgTx (src/web-data.ts workspaceClient), so the checks, the write and the
// audit row share one connection. The rules (dates, snooze, done, order) are in reminders.ts; this file only reads and writes.
// A new reminder locks its person row (FOR KEY SHARE): erase_person takes FOR UPDATE on the same row, so an erasure either sees
// the new reminder and deletes it, or runs first and the reminder is refused (person_inactive).
import { recordAudit } from "../../platform/audit/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import type { Reminder, ReminderKind } from "./contracts.ts";
import { DEFAULT_TIME_ZONE, LIST_LIMIT, reminderAudit, type ReminderStore } from "./reminders.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

const COLS =
  "id::text AS id, person_id::text AS person_id, due_on::text AS due_on, note, kind, assignee_id::text AS assignee_id, " +
  "snoozed_until::text AS snoozed_until, done_at, created_at";

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function toReminder(r: Row): Reminder {
  return {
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
}

export function createPgReminderStore(client: TxClient): ReminderStore {
  return {
    timeZone: (ws) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query("SELECT timezone FROM workspaces WHERE id = $1::uuid", [ws]))[0];
        return text(row?.timezone) ?? DEFAULT_TIME_ZONE;
      }),

    insert: (ws, row, createdAt, by) =>
      withWorkspace(client, ws, async (tx) => {
        const person = rowsOf(await tx.query("SELECT status FROM people WHERE workspace_id = $1::uuid AND id = $2::uuid FOR KEY SHARE", [ws, row.personId]))[0];
        if (!person) return "bad_person";
        if (String(person.status) !== "active") return "person_inactive";
        if (row.assigneeId !== null) {
          const member = rowsOf(await tx.query("SELECT 1 AS ok FROM members WHERE workspace_id = $1::uuid AND id = $2::uuid AND removed_at IS NULL", [ws, row.assigneeId]))[0];
          if (!member) return "bad_assignee";
        }
        const inserted = rowsOf(
          await tx.query(
            "INSERT INTO reminders (workspace_id, person_id, due_on, note, kind, assignee_id, created_by, created_at) " +
              `VALUES ($1::uuid, $2::uuid, $3::date, $4, $5, $6::uuid, $7, $8::timestamptz) RETURNING ${COLS}`,
            [ws, row.personId, row.dueOn, row.note, row.kind, row.assigneeId, by.actor, createdAt],
          ),
        )[0];
        if (!inserted) throw new Error("reminder insert returned no row");
        const r = toReminder(inserted);
        await recordAudit(tx, by.ctx, reminderAudit(by.actor, "reminder.schedule", null, r));
        return r;
      }),

    listOpen: (ws, q) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            `SELECT ${COLS} FROM reminders WHERE workspace_id = $1::uuid AND done_at IS NULL ` +
              "AND (snoozed_until IS NULL OR snoozed_until <= $2::date) AND ($3::uuid IS NULL OR person_id = $3::uuid) " +
              "AND ($4::date IS NULL OR due_on <= $4::date) ORDER BY due_on, created_at, id LIMIT $5",
            [ws, q.today, q.personId, q.dueBefore, LIST_LIMIT],
          ),
        ).map(toReminder),
      ),

    change: (ws, id, decide, by) =>
      withWorkspace(client, ws, async (tx) => {
        const cur = rowsOf(await tx.query(`SELECT ${COLS} FROM reminders WHERE workspace_id = $1::uuid AND id = $2::uuid FOR UPDATE`, [ws, id]))[0];
        if (!cur) return "not_found";
        const before = toReminder(cur);
        const d = decide(before);
        if ("refuse" in d) return d.refuse;
        if ("unchanged" in d) return before;
        const updated = rowsOf(
          await tx.query(
            "UPDATE reminders SET snoozed_until = coalesce($3::date, snoozed_until), done_at = coalesce($4::timestamptz, done_at) " +
              `WHERE workspace_id = $1::uuid AND id = $2::uuid RETURNING ${COLS}`,
            [ws, id, d.patch.snoozedUntil ?? null, d.patch.doneAt ?? null],
          ),
        )[0];
        if (!updated) throw new Error("reminder update returned no row");
        const after = toReminder(updated);
        await recordAudit(tx, by.ctx, reminderAudit(by.actor, d.action, before, after));
        return after;
      }),
  };
}
