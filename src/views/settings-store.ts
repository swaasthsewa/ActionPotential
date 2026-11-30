// Postgres store for /settings. UNVERIFIED: written without a database. RLS limits ap_app to its own workspaces row.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import type { WorkspaceContext } from "../platform/clock/index.ts";
import type { SettingsStore, WorkspaceSettings } from "./settings.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

const toSettings = (r: Row): WorkspaceSettings => ({
  name: String(r.name),
  grievanceContact: r.grievance_contact == null ? null : String(r.grievance_contact),
  consentNoticeDefault: r.default_notice_text == null ? null : String(r.default_notice_text),
  stallWindowDays: Number(r.stall_window_days),
  timezone: String(r.timezone),
});

/** Contact and notice text are personal or free text, so the Audit_Log records only whether they are set and a length. */
export function auditView(s: WorkspaceSettings): Record<string, unknown> {
  return {
    name: s.name,
    stallWindowDays: s.stallWindowDays,
    timezone: s.timezone,
    grievanceContactSet: s.grievanceContact !== null,
    grievanceContactLength: s.grievanceContact?.length ?? 0,
    consentNoticeSet: s.consentNoticeDefault !== null,
    consentNoticeLength: s.consentNoticeDefault?.length ?? 0,
  };
}

export function createPgSettingsStore(client: TxClient): SettingsStore {
  return {
    get: (ws) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query("SELECT name, grievance_contact, default_notice_text, stall_window_days, timezone FROM workspaces WHERE id = $1::uuid", [ws]))[0];
        return row ? toSettings(row) : null;
      }),
    update: (ws, actor, _before, after) =>
      withWorkspace(client, ws, async (tx) => {
        // The audit "before" is read here, under the row lock, so concurrent owner edits record the true previous values.
        const prior = rowsOf(await tx.query("SELECT name, grievance_contact, default_notice_text, stall_window_days, timezone FROM workspaces WHERE id = $1::uuid FOR UPDATE", [ws]))[0];
        const before = prior ? toSettings(prior) : _before;
        await tx.query(
          "UPDATE workspaces SET name = $2, grievance_contact = $3, default_notice_text = $4, stall_window_days = $5, timezone = $6 WHERE id = $1::uuid",
          [ws, after.name, after.grievanceContact, after.consentNoticeDefault, after.stallWindowDays, after.timezone],
        );
        const offset = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
        const ctx: WorkspaceContext = { workspaceId: ws, clockOffsetDays: Number(offset?.clock_offset_days ?? 0) };
        await recordAudit(tx, ctx, { actor, action: "settings.update", entity: "workspace", entityId: ws, before: auditView(before), after: auditView(after) });
      }),
  };
}
