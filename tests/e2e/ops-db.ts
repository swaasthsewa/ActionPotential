// Operator set-up for the /ops sign-in spec (CR-01 task 56.2). ensureOperator goes through the same code as
// `npm run ops:add-operator` (src/ops/add-operator.ts: allow-list, scrypt hash, sealed secret, ops_audit row), on
// ADMIN_DATABASE_URL, which the e2e job sets (a throwaway service container); the writes run as role ap_ops. An operator
// left by an earlier run is reset (new password and secret), so the spec always knows both. ageSession moves a session's
// times back to test the idle limit, which only the admin connection may do. opsAuditCount and demoPersonData serve the console
// tab spec (tasks 59.1 and 59.2): the audit row count of one operator write, and the person data the Workspaces tab must not show.
import pg from "pg";
import { hashPassword } from "../../src/platform/auth/password.ts";
import { addOperator, AddOperatorRefusal } from "../../src/ops/add-operator.ts";
import { secretBoxKey } from "../../src/ops/secret-box.ts";
import { generateSecret } from "../../src/ops/totp.ts";

/** A throwaway operator password. Not a secret: the database is a CI service container. */
export const OPS_TEST_PASSWORD = "e2e-throwaway-operator-phrase";

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set; the e2e job sets it`);
  return v;
}

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: env("ADMIN_DATABASE_URL") });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** The operator emails the e2e job allows (OPS_ALLOWED_EMAILS). */
export const allowedOperatorEmails = (): string[] => env("OPS_ALLOWED_EMAILS").split(",").map((e) => e.trim()).filter(Boolean);

export async function ensureOperator(email: string): Promise<{ email: string; password: string; secret: string }> {
  return withAdmin(async (c) => {
    const deps = {
      allowedEmails: allowedOperatorEmails(),
      totpKey: secretBoxKey(env("OPS_TOTP_KEY")),
      hash: (p: string) => hashPassword(p),
      newSecret: generateSecret,
      transaction: async <T>(fn: (q: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>) => Promise<T>): Promise<T> => {
        await c.query("BEGIN");
        try {
          const out = await fn(async (sql, params) => (await c.query(sql, params)).rows as Record<string, unknown>[]);
          await c.query("COMMIT");
          return out;
        } catch (e) {
          await c.query("ROLLBACK").catch(() => undefined);
          throw e;
        }
      },
    };
    const input = { email, resetPassword: false, resetTotp: false, readPassword: async () => OPS_TEST_PASSWORD };
    let r;
    try {
      r = await addOperator(deps, input);
    } catch (e) {
      if (!(e instanceof AddOperatorRefusal && e.code === "exists")) throw e;
      r = await addOperator(deps, { ...input, resetPassword: true, resetTotp: true });
    }
    if (!r.setup) throw new Error("the operator has no new TOTP secret");
    return { email, password: OPS_TEST_PASSWORD, secret: r.setup.secret };
  });
}

/** Moves the operator's open sessions back by `minutes` (sign-in and last use), as if that much time had passed. */
export async function ageSessions(email: string, minutes: number): Promise<number> {
  return withAdmin(async (c) => {
    const r = await c.query(
      "UPDATE ops_sessions s SET created_at = s.created_at - make_interval(mins => $2), last_seen_at = s.last_seen_at - make_interval(mins => $2), " +
        "expires_at = s.expires_at - make_interval(mins => $2) FROM operators o WHERE o.id = s.operator_id AND o.email = $1 AND s.revoked_at IS NULL",
      [email, minutes],
    );
    return r.rowCount ?? 0;
  });
}

/** The ops_audit actions of this operator's sessions, oldest first. */
export async function sessionAudit(email: string): Promise<string[]> {
  return withAdmin(async (c) => {
    const r = await c.query(
      "SELECT a.action FROM ops_audit a JOIN operators o ON o.id = a.operator_id WHERE o.email = $1 AND a.target_kind = 'ops_session' ORDER BY a.at, a.action",
      [email],
    );
    return r.rows.map((row: { action: string }) => row.action);
  });
}

/** The number of ops_audit rows of this operator with this action (CR1-P12: one per operator write). */
export async function opsAuditCount(email: string, action: string): Promise<number> {
  return withAdmin(async (c) => {
    const r = await c.query("SELECT count(*)::int AS n FROM ops_audit a JOIN operators o ON o.id = a.operator_id WHERE o.email = $1 AND a.action = $2", [email, action]);
    return Number(r.rows[0]?.n ?? 0);
  });
}

/**
 * Person data of every Demo_Copy (CR1-P9 check of the Workspaces tab): the people's names and their identity values (emails,
 * phones). Read on the admin connection, which bypasses row-level security; only the test sees these.
 */
export async function demoPersonData(): Promise<string[]> {
  return withAdmin(async (c) => {
    const r = await c.query(
      "SELECT p.display_name AS v FROM people p JOIN workspaces w ON w.id = p.workspace_id WHERE w.demo_expires_at IS NOT NULL " +
        "UNION SELECT i.value_normalised FROM identities i JOIN workspaces w ON w.id = i.workspace_id WHERE w.demo_expires_at IS NOT NULL",
    );
    return r.rows.map((row: { v: string }) => row.v).filter((v) => v.trim().length >= 3);
  });
}
