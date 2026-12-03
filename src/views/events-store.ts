// Postgres store for /events. UNVERIFIED: written without a database. Columns follow db/migrations/0003 and 0015.
// create() checks the plan's events_active limit before the insert, in the same transaction (CR-01 task 63.2; CR1-R56.3,
// CR1-R56.5): a hard limit throws LimitRefused and nothing is written.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { enforce } from "../platform/limits/enforce.ts";
import { STANDARD_NOTICE, type EventKind, type EventRow, type EventStore } from "./events.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

const COLS =
  "id, name, kind, venue, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, notice_text, notice_version, created_at";

export const toEventRow = (r: Row): EventRow => ({
  id: String(r.id),
  name: String(r.name),
  kind: String(r.kind) as EventKind,
  venue: r.venue == null ? null : String(r.venue),
  startsOn: r.starts_on == null ? null : String(r.starts_on),
  endsOn: r.ends_on == null ? null : String(r.ends_on),
  noticeText: r.notice_text == null ? STANDARD_NOTICE : String(r.notice_text),
  noticeVersion: r.notice_version == null ? "" : String(r.notice_version),
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
});

export function createPgEventStore(client: TxClient): EventStore {
  return {
    list: (ws) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(await tx.query(`SELECT ${COLS} FROM events WHERE workspace_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 200`, [ws])).map(toEventRow),
      ),
    get: (ws, id) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query(`SELECT ${COLS} FROM events WHERE workspace_id = $1::uuid AND id = $2::uuid`, [ws, id]))[0];
        return row ? toEventRow(row) : null;
      }),
    create: (ws, actor, e) =>
      withWorkspace(client, ws, async (tx) => {
        const offset = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
        const ctx: WorkspaceContext = { workspaceId: ws, clockOffsetDays: Number(offset?.clock_offset_days ?? 0) };
        await enforce(tx, ws, "events_active", 1, now(ctx));
        await tx.query(
          `INSERT INTO events (id, workspace_id, name, kind, venue, starts_on, ends_on, notice_version, notice_text, qr_token_hash)
           VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::date, $7::date, $8, $9, $10)`,
          [e.id, ws, e.name, e.kind, e.venue, e.startsOn, e.endsOn, e.noticeVersion, e.noticeText, e.tokenHash],
        );
        await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'visitor_form', $3::uuid)", [ws, e.tokenHash, e.id]);
        await recordAudit(tx, ctx, {
          actor,
          action: "event.create",
          entity: "event",
          entityId: e.id,
          after: { name: e.name, kind: e.kind, venue: e.venue, startsOn: e.startsOn, endsOn: e.endsOn, noticeVersion: e.noticeVersion },
        });
      }),
  };
}
