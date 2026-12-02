// Postgres InviteStore for /invite/[token] (CR-01 task 52.2; AC-R1.4a, AC-R1.5, AC-R25.4). Columns follow db/migrations/0028.
//   * lookup: resolve_public_token (the PublicResolver, on the unscoped client of publicDeps) gives the workspace and the invite
//     id; the invite and the workspace name are then read in a workspace transaction under forced RLS.
//   * createAccount and accept: the invite_create_account and accept_invite definers, on the ap_web_login auth pool
//     (AUTH_DATABASE_URL), because the account and its home workspace live in users, which ap_app cannot reach. Each is one
//     autocommitting call: the invite is locked, used once, and the member.join audit row is written in that call.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { isRole } from "../platform/auth/roles.ts";
import type { PublicResolver } from "./public-consent.ts";
import { isAcceptStatus, type AcceptStatus, type InviteLookup, type InviteState, type InviteStore } from "./invite-accept.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const STATES: readonly InviteState[] = ["open", "expired", "used", "revoked"];

/** An unexpected word from the database is treated as a server failure, never as success. */
const statusOf = (v: unknown): AcceptStatus => {
  if (isAcceptStatus(v)) return v;
  throw new Error("invite function returned an unknown status");
};

export function createPgInviteStore(deps: { resolver: PublicResolver; app: TxClient; login: Pick<TxClient, "query"> }): InviteStore {
  return {
    async lookup(tokenHash) {
      const hit = await deps.resolver.resolve("invite", tokenHash);
      if (!hit) return null;
      return withWorkspace(deps.app, hit.workspaceId, async (tx): Promise<InviteLookup | null> => {
        const row = rowsOf(
          await tx.query(
            "SELECT i.email, i.role, i.expires_at, w.name, (w.demo_expires_at IS NOT NULL) AS demo, " +
              "CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked' WHEN i.accepted_at IS NOT NULL THEN 'used' WHEN i.expires_at <= now() THEN 'expired' ELSE 'open' END AS state " +
              "FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.workspace_id = $1::uuid AND i.id = $2::uuid",
            [hit.workspaceId, hit.targetId],
          ),
        )[0];
        if (!row || !isRole(row.role)) return null;
        const state = STATES.find((s) => s === row.state);
        if (!state) return null;
        return { state, workspaceName: String(row.name), email: String(row.email), role: row.role, expiresAt: iso(row.expires_at), demo: row.demo === true };
      });
    },

    async createAccount(tokenHash, passwordHash) {
      const row = rowsOf(await deps.login.query("SELECT status, user_id FROM invite_create_account($1::bytea, $2::text)", [tokenHash, passwordHash]))[0];
      if (!row) throw new Error("invite_create_account returned no row");
      return { status: statusOf(row.status), userId: row.user_id == null ? null : String(row.user_id) };
    },

    async accept(tokenHash, userId) {
      const row = rowsOf(await deps.login.query("SELECT status FROM accept_invite($1::bytea, $2::uuid)", [tokenHash, userId]))[0];
      if (!row) throw new Error("accept_invite returned no row");
      return statusOf(row.status);
    },
  };
}
