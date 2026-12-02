// Postgres reads for the /admin Audit log tab (CR-01 task 52.4; CR1-R51.2, design "Audit log tab"). Reads only, one workspace
// transaction, forced RLS. The rows are masked when written (recordAudit) and are returned as stored: nothing is unmasked here.
// A member actor is named by role and, while they are an active member, by their sign-in email (members hold no name).
// Newest first, AUDIT_PAGE_SIZE rows a page (one more is read to know whether a next page exists).
// Filters: an action prefix (compared with left(), so "_" in a code is not a LIKE wildcard), a person (the row's record, the
// visitor acting, or the `person` field a draft, outcome or erasure row names), and from/to dates in the workspace's time zone.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { AUDIT_PAGE_SIZE, type AuditPage, type AuditQuery, type AuditRecord } from "./admin-audit.ts";
import { safeTimeZone } from "./zoned-time.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

const role = (v: unknown): AuditRecord["actorRole"] => (v === "owner" || v === "staff" ? v : null);

export const AUDIT_SQL =
  "SELECT a.id, a.created_at, a.actor, a.action, a.entity, a.entity_id, a.before, a.after, " +
  "(SELECT m.role FROM members m WHERE m.workspace_id = a.workspace_id AND a.actor IN (m.id::text, m.user_id::text) LIMIT 1) AS actor_role, " +
  // member_emails (0028) returns the sign-in emails of this workspace's active members only, the same names the Members tab shows.
  "(SELECT e.email FROM members m JOIN member_emails() e ON e.user_id = m.user_id WHERE m.workspace_id = a.workspace_id AND a.actor IN (m.id::text, m.user_id::text) LIMIT 1) AS actor_email " +
  "FROM audit_log a WHERE a.workspace_id = $1::uuid " +
  "AND ($2::text IS NULL OR left(a.action, length($2::text)) = $2::text) " +
  "AND ($3::text IS NULL OR a.entity_id = $3::text OR a.actor = 'person:' || $3::text OR a.after ->> 'person' = $3::text OR a.before ->> 'person' = $3::text) " +
  "AND ($4::date IS NULL OR a.created_at >= ($4::date)::timestamp AT TIME ZONE $6::text) " +
  "AND ($5::date IS NULL OR a.created_at < ($5::date + 1)::timestamp AT TIME ZONE $6::text) " +
  "ORDER BY a.created_at DESC, a.id DESC LIMIT $7 OFFSET $8";

export async function loadAuditPage(client: TxClient, ws: string, q: AuditQuery): Promise<AuditPage> {
  return withWorkspace(client, ws, async (tx) => {
    const w = rowsOf(await tx.query("SELECT timezone FROM workspaces WHERE id = $1::uuid", [ws]))[0];
    const timeZone = safeTimeZone(w?.timezone == null ? null : String(w.timezone));
    const rows = rowsOf(
      await tx.query(AUDIT_SQL, [ws, q.action, q.person, q.from, q.to, timeZone, AUDIT_PAGE_SIZE + 1, (q.page - 1) * AUDIT_PAGE_SIZE]),
    );
    return {
      timeZone,
      hasMore: rows.length > AUDIT_PAGE_SIZE,
      rows: rows.slice(0, AUDIT_PAGE_SIZE).map(
        (r): AuditRecord => ({
          id: String(r.id),
          at: iso(r.created_at),
          actor: String(r.actor),
          actorRole: role(r.actor_role),
          actorEmail: r.actor_email == null ? null : String(r.actor_email),
          action: String(r.action),
          entity: String(r.entity),
          entityId: r.entity_id == null ? null : String(r.entity_id),
          before: r.before ?? null,
          after: r.after ?? null,
        }),
      ),
    };
  });
}
