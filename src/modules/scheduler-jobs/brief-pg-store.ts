// Postgres side of the morning brief (CR-02 W2-D4; CR2-R21.3; migration 0047). Two stores:
//   * createPgBriefJobStore(tx): the Scheduler jobs' reads, on the job's own workspace transaction (runJob already set
//     app.workspace_id, so these are plain queries on `tx`);
//   * createPgBriefSettingsStore(client): the settings page and its route, each call in withWorkspace, the change and its
//     audit row (settings.update with briefAuditView: never the URL) in one transaction.
// The counts read open reminders of active people only, with the same "due" rule as Today (due on or before the day and not
// snoozed past it), and drafts waiting for approval.
import { recordAudit } from "../../platform/audit/index.ts";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { DEFAULT_TIME_ZONE } from "../next-action/reminders.ts";
import { briefAuditView, enqueueBriefSend, isBriefFormat, NO_BRIEF, type BriefJobStore, type BriefSetting } from "./brief.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** Display names read for one brief (the brief shows at most 10 first names). */
export const BRIEF_NAMES_READ = 50;

const SETTING_COLS = "brief_enabled, brief_webhook_enc, brief_webhook_host, brief_format, brief_local_time, timezone, clock_offset_days";

function toSetting(r: Row): BriefSetting {
  const format = text(r.brief_format);
  return {
    enabled: r.brief_enabled === true,
    format: isBriefFormat(format) ? format : null,
    localTime: text(r.brief_local_time),
    urlBox: text(r.brief_webhook_enc),
    host: text(r.brief_webhook_host),
  };
}

export function createPgBriefJobStore(tx: TxClient): BriefJobStore {
  return {
    async setting(ws) {
      const row = rowsOf(await tx.query(`SELECT ${SETTING_COLS} FROM workspaces WHERE id = $1::uuid`, [ws]))[0];
      if (!row) return null;
      return { ...toSetting(row), timeZone: text(row.timezone) ?? DEFAULT_TIME_ZONE, clockOffsetDays: Number(row.clock_offset_days ?? 0) };
    },
    enqueueSend: (ws, day) => enqueueBriefSend(tx, ws, day),
    async counts(ws, day) {
      const due = rowsOf(
        await tx.query(
          "SELECT count(*) FILTER (WHERE r.due_on <= $2::date) AS due, count(*) FILTER (WHERE r.due_on < $2::date) AS overdue FROM reminders r " +
            "JOIN people p ON p.id = r.person_id AND p.workspace_id = r.workspace_id " +
            "WHERE r.workspace_id = $1::uuid AND r.done_at IS NULL AND (r.snoozed_until IS NULL OR r.snoozed_until <= $2::date) AND p.status = 'active'",
          [ws, day],
        ),
      )[0];
      const names = rowsOf(
        await tx.query(
          "SELECT p.display_name, min(r.due_on) AS first_due FROM reminders r JOIN people p ON p.id = r.person_id AND p.workspace_id = r.workspace_id " +
            "WHERE r.workspace_id = $1::uuid AND r.done_at IS NULL AND r.due_on <= $2::date AND (r.snoozed_until IS NULL OR r.snoozed_until <= $2::date) " +
            "AND p.status = 'active' GROUP BY p.id, p.display_name ORDER BY first_due, p.id LIMIT $3",
          [ws, day, BRIEF_NAMES_READ],
        ),
      ).map((r) => String(r.display_name ?? ""));
      const drafts = rowsOf(await tx.query("SELECT count(*) AS n FROM drafts WHERE workspace_id = $1::uuid AND status = 'waiting'", [ws]))[0];
      return { remindersDue: Number(due?.due ?? 0), overdue: Number(due?.overdue ?? 0), draftsWaiting: Number(drafts?.n ?? 0), names };
    },
  };
}

export interface BriefSettingsRead extends BriefSetting {
  timeZone: string;
}

export interface BriefSettingsStore {
  get(workspaceId: string): Promise<BriefSettingsRead | null>;
  /** Saves the setting and writes one audit row (settings.update, the brief part only) with before and after, in one transaction. */
  save(workspaceId: string, actor: string, next: BriefSetting): Promise<void>;
}

export function createPgBriefSettingsStore(client: TxClient): BriefSettingsStore {
  return {
    get: (ws) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query(`SELECT ${SETTING_COLS} FROM workspaces WHERE id = $1::uuid`, [ws]))[0];
        return row ? { ...toSetting(row), timeZone: text(row.timezone) ?? DEFAULT_TIME_ZONE } : null;
      }),
    save: (ws, actor, next) =>
      withWorkspace(client, ws, async (tx) => {
        const prior = rowsOf(await tx.query(`SELECT ${SETTING_COLS} FROM workspaces WHERE id = $1::uuid FOR UPDATE`, [ws]))[0];
        if (!prior) throw new Error("workspace not found");
        const before = toSetting(prior);
        await tx.query(
          "UPDATE workspaces SET brief_enabled = $2, brief_webhook_enc = $3, brief_webhook_host = $4, brief_format = $5, brief_local_time = $6 WHERE id = $1::uuid",
          [ws, next.enabled, next.urlBox, next.host, next.format, next.localTime],
        );
        await recordAudit(tx, { workspaceId: ws, clockOffsetDays: Number(prior.clock_offset_days ?? 0) }, {
          actor,
          // The existing settings code ("Workspace settings changed" on the audit tab), with the brief's part only.
          action: "settings.update",
          entity: "workspace",
          entityId: ws,
          before: { morning_brief: briefAuditView(before) },
          after: { morning_brief: briefAuditView(next) },
        });
      }),
  };
}

export { NO_BRIEF };
