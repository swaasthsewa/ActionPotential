// Postgres MembersStore for the /admin Members and roles tab (CR-01 task 52.2; CR1-R51.2, CR1-R51.3, AC-R1.4a). Columns follow
// db/migrations/0001, 0002, 0026, 0027 and 0028. Every call is one workspace transaction on the createPgTx client (CR1-R1),
// and every change writes its one masked audit row in that transaction (recordAudit masks the email).
// The last-owner rule is checked here under the same advisory lock the members_keep_an_owner trigger takes, so the owner gets
// the plain refusal; the trigger is the guarantee, and its restrict_violation (23001) maps to the same refusal.
// A new invite takes a member place: createInvite checks the plan's members limit (members plus open invites) before the
// insert, in the same transaction (CR-01 task 63.2; CR1-R56.3, CR1-R56.5); a hard limit throws LimitRefused, nothing written.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { now, type WorkspaceContext } from "../platform/clock/index.ts";
import { enforce } from "../platform/limits/enforce.ts";
import { isRole, type Role } from "../platform/auth/roles.ts";
import type { AdminSummary } from "./admin.ts";
import type { ChangeResult, InviteRow, MemberRow, MembersStore } from "./admin-members.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const roleOf = (v: unknown): Role => (isRole(v) ? v : "staff");

/** SQLSTATE of the members_keep_an_owner trigger (migration 0028). */
export const LAST_OWNER_SQLSTATE = "23001";
const isLastOwnerError = (e: unknown): boolean => (e as { code?: string })?.code === LAST_OWNER_SQLSTATE;

async function contextOf(tx: TxClient, ws: string): Promise<WorkspaceContext> {
  const row = rowsOf(await tx.query("SELECT clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
  return { workspaceId: ws, clockOffsetDays: Number(row?.clock_offset_days ?? 0) };
}

/** Serialises owner changes of one workspace with the trigger's lock (same key), then says whether another active owner exists. */
async function anotherOwner(tx: TxClient, ws: string, memberId: string): Promise<boolean> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('members_owner:' || $1::uuid::text, 0))", [ws]);
  const rows = rowsOf(
    await tx.query("SELECT 1 FROM members WHERE workspace_id = $1::uuid AND role = 'owner' AND removed_at IS NULL AND id <> $2::uuid LIMIT 1", [ws, memberId]),
  );
  return rows.length > 0;
}

/** The member row, locked for this transaction; null when it is not an active member of the workspace. */
async function lockMember(tx: TxClient, ws: string, memberId: string): Promise<{ role: Role } | null> {
  const row = rowsOf(await tx.query("SELECT role FROM members WHERE workspace_id = $1::uuid AND id = $2::uuid AND removed_at IS NULL FOR UPDATE", [ws, memberId]))[0];
  return row ? { role: roleOf(row.role) } : null;
}

export function createPgMembersStore(client: TxClient): MembersStore {
  return {
    summary: (ws) =>
      withWorkspace(client, ws, async (tx): Promise<AdminSummary> => {
        const row = rowsOf(
          await tx.query(
            "SELECT (SELECT count(*) FROM members WHERE workspace_id = $1::uuid AND removed_at IS NULL) AS members, " +
              "(SELECT count(*) FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'mcp_key' AND revoked_at IS NULL) AS mcp_keys, " +
              "(SELECT count(*) FROM erasure_requests WHERE workspace_id = $1::uuid AND completed_at IS NULL) AS erasures",
            [ws],
          ),
        )[0];
        return { members: Number(row?.members ?? 0), mcpKeys: Number(row?.mcp_keys ?? 0), openErasureRequests: Number(row?.erasures ?? 0) };
      }),

    list: (ws) =>
      withWorkspace(client, ws, async (tx) => {
        const members: MemberRow[] = rowsOf(
          await tx.query(
            "SELECT m.id, m.role, m.created_at, e.email FROM members m LEFT JOIN member_emails() e ON e.user_id = m.user_id " +
              "WHERE m.workspace_id = $1::uuid AND m.removed_at IS NULL ORDER BY (m.role = 'owner') DESC, m.created_at, m.id",
            [ws],
          ),
        ).map((r) => ({ id: String(r.id), email: r.email == null ? null : String(r.email), role: roleOf(r.role), joinedAt: iso(r.created_at) }));
        const invites: InviteRow[] = rowsOf(
          await tx.query(
            "SELECT id, email, role, created_at, expires_at FROM invites WHERE workspace_id = $1::uuid " +
              "AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id",
            [ws],
          ),
        ).map((r) => ({ id: String(r.id), email: String(r.email), role: roleOf(r.role), createdAt: iso(r.created_at), expiresAt: iso(r.expires_at) }));
        return { members, invites };
      }),

    setRole: async (ws, actor, memberId, role) => {
      try {
        return await withWorkspace(client, ws, async (tx): Promise<ChangeResult> => {
          // The owner lock first, then the row. The trigger takes the same lock again, which this transaction already holds.
          const keeps = await anotherOwner(tx, ws, memberId);
          const m = await lockMember(tx, ws, memberId);
          if (!m) return "not_found";
          if (m.role === role) return "unchanged";
          if (m.role === "owner" && !keeps) return "last_owner";
          await tx.query("UPDATE members SET role = $3 WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, memberId, role]);
          await recordAudit(tx, await contextOf(tx, ws), { actor, action: "member.role_change", entity: "member", entityId: memberId, before: { role: m.role }, after: { role } });
          return "ok";
        });
      } catch (e) {
        if (isLastOwnerError(e)) return "last_owner";
        throw e;
      }
    },

    remove: async (ws, actor, memberId) => {
      try {
        return await withWorkspace(client, ws, async (tx): Promise<Exclude<ChangeResult, "unchanged">> => {
          const keeps = await anotherOwner(tx, ws, memberId);
          const m = await lockMember(tx, ws, memberId);
          if (!m) return "not_found";
          if (m.role === "owner" && !keeps) return "last_owner";
          await tx.query("UPDATE members SET removed_at = now() WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, memberId]);
          await recordAudit(tx, await contextOf(tx, ws), { actor, action: "member.remove", entity: "member", entityId: memberId, before: { role: m.role, active: true }, after: { role: m.role, active: false } });
          return "ok";
        });
      } catch (e) {
        if (isLastOwnerError(e)) return "last_owner";
        throw e;
      }
    },

    createInvite: (ws, actor, invite) =>
      withWorkspace(client, ws, async (tx) => {
        // One open invite per email at a time, and none for someone who is already a member. Taken under a lock per workspace
        // and email, so two posts of the same form cannot both pass the check.
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('invite:' || $1::uuid::text || ':' || $2, 0))", [ws, invite.email]);
        const member = rowsOf(await tx.query("SELECT 1 FROM member_emails() WHERE email = $1 LIMIT 1", [invite.email]));
        if (member.length > 0) return { ok: false as const, code: "invite_member" as const };
        const open = rowsOf(
          await tx.query(
            "SELECT 1 FROM invites WHERE workspace_id = $1::uuid AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() LIMIT 1",
            [ws, invite.email],
          ),
        );
        if (open.length > 0) return { ok: false as const, code: "invite_open" as const };
        await enforce(tx, ws, "members", 1, now(await contextOf(tx, ws)));
        const row = rowsOf(
          await tx.query(
            "INSERT INTO invites (workspace_id, email, role, invited_by, expires_at) VALUES ($1::uuid, $2, $3, $4::uuid, now() + interval '7 days') RETURNING id, expires_at",
            [ws, invite.email, invite.role, actor],
          ),
        )[0];
        if (!row) throw new Error("the invite insert returned no row");
        const id = String(row.id);
        // The token row has no expiry of its own: the invite row decides, so the accept page can say why a link stopped working.
        await tx.query("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'invite', $3::uuid)", [ws, invite.tokenHash, id]);
        await recordAudit(tx, await contextOf(tx, ws), {
          actor,
          action: "member.invite",
          entity: "invite",
          entityId: id,
          before: null,
          after: { email: invite.email, role: invite.role, expiresAt: iso(row.expires_at) },
        });
        return { ok: true as const, id };
      }),

    revokeInvite: (ws, actor, inviteId) =>
      withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(
          await tx.query(
            "UPDATE invites SET revoked_at = now(), revoked_by = $3::uuid WHERE workspace_id = $1::uuid AND id = $2::uuid AND accepted_at IS NULL AND revoked_at IS NULL RETURNING role",
            [ws, inviteId, actor],
          ),
        )[0];
        if (!row) return "gone" as const;
        await recordAudit(tx, await contextOf(tx, ws), { actor, action: "invite.revoke", entity: "invite", entityId: inviteId, before: { status: "open", role: roleOf(row.role) }, after: { status: "revoked" } });
        return "ok" as const;
      }),
  };
}
