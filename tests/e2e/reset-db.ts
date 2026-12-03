// Database helpers for the password reset spec (CR-02 task W2-A6; CR2-R18.1 to CR2-R18.4). ADMIN_DATABASE_URL, which the e2e
// job sets (a throwaway service container), as in ops-db.ts and db.ts. The reads see the Simulator outbox (account_mail_outbox,
// migration 0043), which no app role may read; the writes only move a link's times back (as expireGuardianRequest does) or
// add a staff member to an owner's workspace for the issued-link test. Synthetic data only.
import pg from "pg";
import { hashPassword } from "../../src/platform/auth/password.ts";

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.ADMIN_DATABASE_URL;
  if (!url) throw new Error("ADMIN_DATABASE_URL is not set; the e2e job sets it");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** The Simulator's mails to this address, oldest first. */
export async function outboxFor(email: string): Promise<{ kind: string; subject: string; body: string }[]> {
  return withAdmin(async (c) => {
    const r = await c.query("SELECT kind, subject, body FROM account_mail_outbox WHERE to_address = $1 ORDER BY created_at, id", [email.toLowerCase()]);
    return r.rows as { kind: string; subject: string; body: string }[];
  });
}

/** The path of the reset link in a mail body (/reset/<token>). */
export function resetPathIn(body: string): string {
  const m = /https?:\/\/[^/\s]+(\/reset\/[A-Za-z0-9_-]{43})\n/.exec(body);
  if (!m) throw new Error("the mail holds no reset link");
  return m[1];
}

/** Waits for the newest mail to this address: the request answers before the Simulator writes it. */
export async function newestResetPath(email: string, atLeast = 1, timeoutMs = 10_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const mails = await outboxFor(email);
    if (mails.length >= atLeast) return resetPathIn(mails[mails.length - 1].body);
    if (Date.now() > end) throw new Error(`no reset mail for ${email}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Moves this account's open links 31 minutes into the past (both times, so the 30-minute check still holds). */
export async function expireResetLinks(email: string): Promise<number> {
  return withAdmin(async (c) => {
    const r = await c.query(
      "UPDATE password_reset_tokens t SET created_at = t.created_at - interval '31 minutes', expires_at = t.expires_at - interval '31 minutes' " +
        "FROM users u WHERE u.id = t.user_id AND u.email = $1 AND t.used_at IS NULL AND t.void_at IS NULL",
      [email.toLowerCase()],
    );
    return r.rowCount ?? 0;
  });
}

/** The password reset audit actions in the account's home workspace, oldest first. */
export async function resetAudit(email: string): Promise<{ action: string; after: string }[]> {
  return withAdmin(async (c) => {
    const r = await c.query(
      "SELECT a.action, a.after::text AS after FROM audit_log a JOIN users u ON u.home_workspace_id = a.workspace_id WHERE u.email = $1 " +
        "AND (a.action LIKE 'password.%' OR a.action = 'member.reset_link') ORDER BY a.created_at, a.id",
      [email.toLowerCase()],
    );
    return r.rows as { action: string; after: string }[];
  });
}

/** The account's live sessions. */
export async function sessionCount(email: string): Promise<number> {
  return withAdmin(async (c) => {
    const r = await c.query("SELECT count(*)::int AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1 AND s.expires_at > now()", [email.toLowerCase()]);
    return Number((r.rows[0] as { n: number }).n);
  });
}

/** Adds a staff member with this email and password to the owner's home workspace (as an accepted invite would). */
export async function addStaffMember(ownerEmail: string, email: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  await withAdmin(async (c) => {
    await c.query("BEGIN");
    try {
      const u = await c.query(
        "INSERT INTO users (email, password_hash, home_workspace_id) SELECT $1, $2, o.home_workspace_id FROM users o WHERE o.email = $3 RETURNING id, home_workspace_id",
        [email.toLowerCase(), hash, ownerEmail.toLowerCase()],
      );
      const row = u.rows[0] as { id: string; home_workspace_id: string } | undefined;
      if (!row) throw new Error("no such owner");
      await c.query("INSERT INTO members (workspace_id, user_id, role) VALUES ($1, $2, 'staff')", [row.home_workspace_id, row.id]);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
  });
}

/** The id of the workspace this account belongs to (for the /ops Workspaces row). */
export async function homeWorkspace(email: string): Promise<string> {
  return withAdmin(async (c) => {
    const r = await c.query("SELECT home_workspace_id AS id FROM users WHERE email = $1", [email.toLowerCase()]);
    const id = (r.rows[0] as { id?: string } | undefined)?.id;
    if (!id) throw new Error("no such account");
    return id;
  });
}
