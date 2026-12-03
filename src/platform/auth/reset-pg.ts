// Postgres stores for password reset (CR-02 task W2-A6; CR2-R18.2, CR2-R18.3; migration 0043). Every call is one definer
// function, so each is one transaction with its audit row.
//   * createPgResetStore: on the ap_web_login auth pool (AUTH_DATABASE_URL), the only role that may run the auth_ reset
//     functions; the client must autocommit (a pool, not an open transaction), as for src/platform/auth/pg-store.ts.
//   * createPgOpsResetStore: on the ap_ops pool (OPS_DATABASE_URL, src/ops/ops-db.ts), for ops_issue_owner_reset only. Its
//     refusals arrive as the function's HINT, as for the other ops_ write functions (src/ops/pg-store.ts).
// Values are always bound, never put in the SQL text. An unexpected word from the database is a failure, never a success.
import type { MemberIssueStatus, OpsResetStore, OwnerIssueRefusal, ResetStatus, ResetStore, UseStatus } from "./reset.ts";

type Row = Record<string, unknown>;
export interface QueryClient {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

function word<T extends string>(v: unknown, allowed: readonly T[], fn: string): T {
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw new Error(`${fn} returned an unknown status`);
}

const STATUS: readonly ResetStatus[] = ["open", "used", "expired", "unknown"];
const USE: readonly UseStatus[] = ["done", "used", "expired", "unknown"];
const ISSUE: readonly MemberIssueStatus[] = ["issued", "not_owner", "not_found", "self"];
const OWNER_REFUSALS: readonly OwnerIssueRefusal[] = ["not_operator", "no_workspace", "demo_copy", "not_owner"];

export function createPgResetStore(client: QueryClient): ResetStore {
  const q = async (sql: string, params: unknown[]): Promise<Row[]> => rowsOf(await client.query(sql, params));
  return {
    async request(email, tokenHash) {
      const row = (await q("SELECT reset_id, to_address FROM auth_request_password_reset($1::text, $2::bytea)", [email, tokenHash]))[0];
      return row ? { resetId: String(row.reset_id), to: String(row.to_address) } : null;
    },
    async mailed(resetId, sender, sent) {
      await q("SELECT auth_password_reset_mailed($1::uuid, $2::text, $3::boolean)", [resetId, sender, sent]);
    },
    async status(tokenHash) {
      const row = (await q("SELECT status, email FROM auth_password_reset_status($1::bytea)", [tokenHash]))[0];
      const status = word(row?.status, STATUS, "auth_password_reset_status");
      return { status, email: status === "open" && typeof row?.email === "string" ? row.email : null };
    },
    async use(tokenHash, passwordHash) {
      const row = (await q("SELECT status FROM auth_use_password_reset($1::bytea, $2::text)", [tokenHash, passwordHash]))[0];
      return word(row?.status, USE, "auth_use_password_reset");
    },
    async issueForMember(sessionHash, memberId, tokenHash) {
      const row = (await q("SELECT status FROM auth_issue_member_reset($1::text, $2::uuid, $3::bytea)", [sessionHash, memberId, tokenHash]))[0];
      return word(row?.status, ISSUE, "auth_issue_member_reset");
    },
  };
}

export function createPgOpsResetStore(client: QueryClient): OpsResetStore {
  return {
    async issueForOwner(workspaceId, email, tokenHash, operatorId) {
      try {
        const row = rowsOf(
          await client.query("SELECT reset_id FROM ops_issue_owner_reset($1::uuid, $2::text, $3::bytea, $4::uuid)", [workspaceId, email, tokenHash, operatorId]),
        )[0];
        if (!row?.reset_id) throw new Error("ops_issue_owner_reset returned no row");
        return { ok: true };
      } catch (e) {
        const hint = (e as { hint?: unknown }).hint;
        if (typeof hint === "string" && (OWNER_REFUSALS as readonly string[]).includes(hint)) return { ok: false, reason: hint as OwnerIssueRefusal };
        throw e;
      }
    },
  };
}
