// Postgres AuthStore (task 11.1). UNVERIFIED: written without a database. Every call goes through a SECURITY DEFINER function
// from migrations 0011 and 0012. The client must connect as ap_web_login (AUTH_DATABASE_URL), the only role allowed to call most of them, because users and sessions are not reachable by ap_app and a sign-in happens before any workspace is set.
// `client` must autocommit (a pool, not an open transaction); each function is one transaction.
import { isRole } from "./roles.ts";
import { AuthRefusal, EmailTaken, type AuthStore } from "./signup.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

export function createPgAuthStore(client: { query(sql: string, params?: unknown[]): Promise<unknown> }): AuthStore {
  return {
    createAccount: async (a) => {
      try {
        const row = rowsOf(
          await client.query(
            "SELECT user_id, workspace_id, member_id FROM auth_create_account($1::text, $2::text, $3::text, $4::text)",
            [a.email, a.passwordHash, a.workspaceName, a.signingKeyId],
          ),
        )[0];
        if (!row) throw new Error("auth_create_account returned no row");
        return { userId: String(row.user_id), workspaceId: String(row.workspace_id), memberId: String(row.member_id) };
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === "23505") throw new EmailTaken();
        // The users.email CHECK (lowercase, at most 254): normaliseEmail should prevent it, but if it does not the person sees an email error.
        if (code === "23514") throw new AuthRefusal("email");
        throw e;
      }
    },
    findCredentials: async (email) => {
      const row = rowsOf(await client.query("SELECT user_id, workspace_id, password_hash FROM auth_find_credentials($1::text)", [email]))[0];
      return row ? { userId: String(row.user_id), workspaceId: String(row.workspace_id), passwordHash: String(row.password_hash) } : null;
    },
    createSession: async (userId, tokenHash, expiresAt) => {
      await client.query("SELECT auth_create_session($1::uuid, $2::text, $3::timestamptz)", [userId, tokenHash, expiresAt.toISOString()]);
    },
    updatePasswordHash: async (userId, passwordHash) => {
      await client.query("SELECT auth_update_password_hash($1::uuid, $2::text)", [userId, passwordHash]);
    },
    resolveSession: async (tokenHash, now) => {
      const row = rowsOf(await client.query("SELECT user_id, workspace_id, member_id, role FROM auth_resolve_session($1::text, $2::timestamptz)", [tokenHash, now.toISOString()]))[0];
      if (!row || !isRole(row.role)) return null;
      return { userId: String(row.user_id), workspaceId: String(row.workspace_id), memberId: String(row.member_id), role: row.role };
    },
    deleteSession: async (tokenHash) => {
      await client.query("SELECT auth_delete_session($1::text)", [tokenHash]);
    },
    purgeExpiredSessions: async () => {
      const row = rowsOf(await client.query("SELECT purge_expired_sessions() AS purged"))[0];
      return Number(row?.purged ?? 0);
    },
  };
}
