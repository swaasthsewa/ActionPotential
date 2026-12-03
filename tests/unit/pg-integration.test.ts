// Cheap Postgres integration checks for the SQL that unit tests only see through fakes: the SECURITY DEFINER functions of
// migrations 0002, 0007, 0010, 0011, 0012 and 0013, the Postgres stores for drafts and settings, and the createPgTx join.
// SKIPPED unless AP_TEST_DATABASE_URL is set (a database with migrations 0001 to 0016 applied, see `npm run db:migrate`, and a
// role that may SET ROLE ap_app, ap_web_login and ap_demo_purger, such as a superuser). It also needs the `pg` package.
// Files run in parallel against one database in CI, so list assertions check that ids are present or absent, never the exact set.
// DATA LEFT BEHIND: accounts, workspaces and rows stay in the database (append-only tables block deletes). Use a disposable database.
// UNVERIFIED: this file has not been seen passing against Postgres yet; the CI `postgres` job is its first run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { createPgDraftStore } from "../../src/modules/drafts/pg-store.ts";
import type { Draft } from "../../src/modules/drafts/index.ts";
import { createPgSettingsStore } from "../../src/views/settings-store.ts";
import type { WorkspaceSettings } from "../../src/views/settings.ts";
import { createPgPersonWriter, createPgPublicResolver, issueReceiptToken } from "../../src/views/public-store.ts";
import { createPgAuthStore } from "../../src/platform/auth/pg-store.ts";
import { EmailTaken } from "../../src/platform/auth/signup.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";

const URL = process.env.AP_TEST_DATABASE_URL;
const skip = URL ? false : "AP_TEST_DATABASE_URL is not set; needs a real Postgres";

type Row = Record<string, unknown>;
interface Conn { query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>; release(): void }
interface Pool { connect(): Promise<Conn>; query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>; end(): Promise<void> }
const txOf = (pool: Pool) => createPgTx(pool as unknown as PgPool);

async function openPool(role?: string): Promise<Pool> {
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: { connectionString: string; max: number; options?: string }) => Pool } };
  return new pg.default.Pool({ connectionString: URL!, max: 6, ...(role ? { options: `-c role=${role}` } : {}) });
}

/** Runs fn in one transaction as `role` (SET LOCAL ROLE), with app.workspace_id set when a workspace is given. */
async function asRole<T>(pool: Pool, role: string, workspaceId: string | null, fn: (q: Conn["query"]) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`SET LOCAL ROLE ${role}`);
    if (workspaceId) await c.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
    const out = await fn(c.query.bind(c));
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

const makeWorkspace = (pool: Pool, id: string, demoExpiresSql: string | null, name = "pg-integration") =>
  asRole(pool, "ap_app", id, (q) =>
    q(`INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, $2, 'k1', ${demoExpiresSql ?? "NULL"})`, [id, name]),
  );

const purge = (pool: Pool, id: string) => asRole(pool, "ap_app", id, (q) => q("SELECT purge_demo_workspace($1::uuid)", [id]));

async function listAllWorkspaceIds(pool: Pool): Promise<string[]> {
  const out: string[] = [];
  let after: string | null = null;
  for (;;) {
    const rows: Row[] = (await asRole(pool, "ap_app", randomUUID(), (q) => q("SELECT id FROM list_workspace_ids($1::uuid, 1000)", [after]))).rows;
    out.push(...rows.map((r) => String(r.id)));
    if (rows.length < 1000) return out;
    after = String(rows[rows.length - 1].id);
  }
}

// ---- auth definer functions (0011, 0012) ----

test("auth functions work as ap_web_login: create account, find credentials, session, password update, duplicate email", { skip }, async () => {
  const pool = await openPool();
  try {
    const email = `${randomUUID()}@example.test`;
    const web = <T>(fn: (q: Conn["query"]) => Promise<T>) => asRole(pool, "ap_web_login", null, fn);
    const created = (await web((q) => q("SELECT user_id, workspace_id, member_id FROM auth_create_account($1, 'hash-1', 'Auth test', 'k1')", [email]))).rows[0];
    assert.ok(created.user_id && created.workspace_id && created.member_id);

    const found = (await web((q) => q("SELECT user_id, workspace_id, password_hash FROM auth_find_credentials($1)", [email]))).rows[0];
    assert.equal(found.user_id, created.user_id);
    assert.equal(found.workspace_id, created.workspace_id);
    assert.equal(found.password_hash, "hash-1");
    assert.equal((await web((q) => q("SELECT * FROM auth_find_credentials($1)", [`${randomUUID()}@example.test`]))).rows.length, 0);

    const token = `t-${randomUUID()}`;
    const expires = new Date(Date.now() + 3_600_000).toISOString();
    await web((q) => q("SELECT auth_create_session($1::uuid, $2, $3::timestamptz)", [created.user_id, token, expires]));
    const resolved = (await web((q) => q("SELECT user_id, workspace_id, member_id, role FROM auth_resolve_session($1, now())", [token]))).rows[0];
    assert.equal(resolved.user_id, created.user_id);
    assert.equal(resolved.member_id, created.member_id);
    assert.equal(resolved.role, "owner");

    await web((q) => q("SELECT auth_update_password_hash($1::uuid, 'hash-2')", [created.user_id]));
    assert.equal((await web((q) => q("SELECT password_hash FROM auth_find_credentials($1)", [email]))).rows[0].password_hash, "hash-2");

    // A duplicate email raises unique_violation and creates no second workspace.
    await assert.rejects(
      () => web((q) => q("SELECT * FROM auth_create_account($1, 'hash-3', 'Auth test 2', 'k1')", [email])),
      (e: unknown) => (e as { code?: string }).code === "23505",
    );

    await web((q) => q("SELECT auth_delete_session($1)", [token]));
    assert.equal((await web((q) => q("SELECT * FROM auth_resolve_session($1, now())", [token]))).rows.length, 0);
  } finally {
    await pool.end();
  }
});

test("createPgAuthStore maps a duplicate email to EmailTaken and round-trips a session through ap_web_login", { skip }, async () => {
  // The adapter takes an autocommitting client. A pool whose connections run as ap_web_login stands in for AUTH_DATABASE_URL.
  const pool = await openPool("ap_web_login");
  try {
    const store = createPgAuthStore(pool);
    const email = `${randomUUID()}@example.test`;
    const account = await store.createAccount({ email, passwordHash: "h1", workspaceName: "Adapter test", signingKeyId: "k1" });
    await assert.rejects(() => store.createAccount({ email, passwordHash: "h2", workspaceName: "Adapter test 2", signingKeyId: "k1" }), EmailTaken);
    assert.equal((await store.findCredentials(email))?.userId, account.userId);
    const at = new Date(Date.now() + 3_600_000);
    const token = `t-${randomUUID()}`;
    await store.createSession(account.userId, token, at);
    const session = await store.resolveSession(token, new Date());
    assert.equal(session?.memberId, account.memberId);
    assert.equal(session?.role, "owner");
  } finally {
    await pool.end();
  }
});

test("ap_app cannot execute the sign-in functions and ap_web_login has no table grants", { skip }, async () => {
  const pool = await openPool();
  try {
    const denied = /permission denied for function/;
    const app = <T>(fn: (q: Conn["query"]) => Promise<T>) => asRole(pool, "ap_app", randomUUID(), fn);
    await assert.rejects(() => app((q) => q("SELECT * FROM auth_find_credentials('nobody@example.test')")), denied);
    await assert.rejects(() => app((q) => q("SELECT auth_create_session($1::uuid, 'x', now() + interval '1 hour')", [randomUUID()])), denied);
    await assert.rejects(() => app((q) => q("SELECT auth_update_password_hash($1::uuid, 'x')", [randomUUID()])), denied);
    await assert.rejects(() => asRole(pool, "ap_web_login", null, (q) => q("SELECT * FROM users")), /permission denied for table users/);
    await assert.rejects(() => asRole(pool, "ap_app", randomUUID(), (q) => q("SELECT * FROM sessions")), /permission denied for table sessions/);
  } finally {
    await pool.end();
  }
});

// ---- workspace listing and demo expiry (0007, 0010, 0013) ----

test("list_workspace_ids and expired_demo_workspaces separate real, live demo and expired demo workspaces", { skip }, async () => {
  const pool = await openPool();
  try {
    const real = randomUUID(), live = randomUUID(), expired = randomUUID();
    await makeWorkspace(pool, real, null);
    await makeWorkspace(pool, live, "now() + interval '1 day'");
    await makeWorkspace(pool, expired, "now() - interval '1 day'");

    const listed = await listAllWorkspaceIds(pool);
    assert.ok(listed.includes(real), "a real workspace is listed");
    assert.ok(listed.includes(live), "an unexpired demo workspace is listed");
    assert.ok(!listed.includes(expired), "an expired demo workspace is not listed");

    // Keyset paging: ids after the first one never include it, and a page holds at most the limit.
    const sorted = [...listed].sort();
    const page = (await asRole(pool, "ap_app", real, (q) => q("SELECT id FROM list_workspace_ids($1::uuid, 1)", [sorted[0]]))).rows;
    assert.equal(page.length, 1);
    assert.ok(String(page[0].id) > sorted[0]);

    const due = (await asRole(pool, "ap_app", real, (q) => q("SELECT id FROM expired_demo_workspaces(now(), 1000)"))).rows.map((r) => String(r.id));
    assert.ok(due.includes(expired), "the expired copy is due");
    assert.ok(!due.includes(live) && !due.includes(real), "neither a live copy nor a real workspace is due");
    const earlier = (await asRole(pool, "ap_app", real, (q) => q("SELECT id FROM expired_demo_workspaces(now() - interval '2 days', 1000)"))).rows.map((r) => String(r.id));
    assert.ok(!earlier.includes(expired), "the copy is not due when measured two days ago");

    await purge(pool, expired);
    assert.ok(!(await asRole(pool, "ap_app", real, (q) => q("SELECT id FROM expired_demo_workspaces(now(), 1000)"))).rows.some((r) => String(r.id) === expired));
  } finally {
    await pool.end();
  }
});

test("purge_demo_workspace refuses a real workspace and returns NULL for an unknown id", { skip }, async () => {
  const pool = await openPool();
  try {
    const real = randomUUID();
    await makeWorkspace(pool, real, null);
    await assert.rejects(() => purge(pool, real), (e: unknown) => (e as { code?: string }).code === "42501" && /not an expired demo copy/.test((e as Error).message));
    const unknown = randomUUID();
    assert.equal((await asRole(pool, "ap_app", unknown, (q) => q("SELECT purge_demo_workspace($1::uuid) AS counts", [unknown]))).rows[0].counts, null);
    assert.equal((await asRole(pool, "ap_app", real, (q) => q("SELECT count(*) AS n FROM workspaces WHERE id = $1::uuid", [real]))).rows[0].n, "1");
  } finally {
    await pool.end();
  }
});

// ---- Postgres stores through createPgTx ----

const draftFor = (ws: string, person: string, over: Partial<Draft> = {}): Draft => ({
  id: randomUUID(),
  workspaceId: ws,
  personId: person,
  channel: "email",
  purpose: "follow_up",
  body: "Hello",
  subject: "Nice to meet you",
  evidenceRefs: ["ev1"],
  status: "waiting",
  blockedReason: null,
  approvedBy: null,
  handedOverAt: null,
  createdAt: new Date().toISOString(),
  simulated: false,
  ...over,
});

test("drafts saveIf writes when the status matches and refuses when it does not", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { client } = txOf(pool);
    const ws = randomUUID(), person = randomUUID();
    await withWorkspace(client, ws, async (tx) => {
      await tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'drafts', 'k1')", [ws]);
      await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, 'Person')", [person, ws]);
    });
    const store = createPgDraftStore(client);
    const draft = draftFor(ws, person);
    const by = (action: "draft.create" | "draft.approve" | "draft.block" | "draft.skip", workspaceId = ws) => ({ actor: "member-1", ctx: { workspaceId, clockOffsetDays: 0 }, action });
    await store.insert(draft, by("draft.create"));
    // 0038 (CR2-R9.1) adds origin, campaign_id and sent_confirmed_at; the store reads them with their defaults.
    assert.deepEqual(await store.get(ws, draft.id), { origin: "manual", campaignId: null, sentConfirmedAt: null, ...draft, createdAt: new Date(draft.createdAt).toISOString() });

    const approved = { ...draft, status: "approved" as const };
    assert.equal(await store.saveIf(approved, "waiting", by("draft.approve")), true, "status is waiting, so the write lands");
    assert.equal((await store.get(ws, draft.id))?.status, "approved");

    const blocked = { ...draft, status: "blocked" as const, blockedReason: "withdrawn" };
    assert.equal(await store.saveIf(blocked, "waiting", by("draft.block")), false, "status is no longer waiting, so nothing is written");
    const after = await store.get(ws, draft.id);
    assert.equal(after?.status, "approved");
    assert.equal(after?.blockedReason, null);
    assert.equal(await store.saveIf(blocked, "approved", by("draft.block")), true);
    assert.equal((await store.get(ws, draft.id))?.blockedReason, "withdrawn");
    assert.equal((await store.forPerson(ws, person)).length, 1);

    // Another workspace cannot see or change the draft (forced RLS).
    const other = randomUUID();
    await withWorkspace(client, other, (tx) => tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'other', 'k1')", [other]));
    assert.equal(await store.get(other, draft.id), null);
    assert.equal(await store.saveIf({ ...draft, workspaceId: other, status: "skipped" }, "blocked", by("draft.skip", other)), false);
  } finally {
    await pool.end();
  }
});

const settings = (stallWindowDays: number, name: string): WorkspaceSettings => ({ name, grievanceContact: null, consentNoticeDefault: null, stallWindowDays, timezone: "Asia/Kolkata" });

test("settings update takes the row lock, so two concurrent edits record a consistent audit before and after", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { client } = txOf(pool);
    const ws = randomUUID();
    await withWorkspace(client, ws, (tx) => tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'settings', 'k1')", [ws]));
    const store = createPgSettingsStore(client);
    const original = await store.get(ws);
    assert.equal(original?.stallWindowDays, 45);
    assert.equal(original?.consentNoticeDefault, null);

    // Both callers pass the same stale `before`; the store must read the real previous values under FOR UPDATE.
    await Promise.all([store.update(ws, "staff:a", original!, settings(50, "settings A")), store.update(ws, "staff:b", original!, settings(60, "settings B"))]);

    const rows = await withWorkspace(client, ws, async (tx) =>
      ((await tx.query("SELECT before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = 'settings.update'", [ws])) as { rows: Row[] }).rows,
    );
    assert.equal(rows.length, 2);
    const view = (r: Row, k: "before" | "after") => (r[k] as { stallWindowDays: number }).stallWindowDays;
    const first = rows.find((r) => view(r, "before") === 45);
    assert.ok(first, "one edit saw the original value");
    const second = rows.find((r) => r !== first)!;
    assert.equal(view(second, "before"), view(first, "after"), "the second edit's before is the first edit's after");
    assert.equal((await store.get(ws))?.stallWindowDays, view(second, "after"));
  } finally {
    await pool.end();
  }
});

test("createPgTx joins the public-consent writes into one transaction: a throw rolls back the person and the identity", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { client, runner } = txOf(pool);
    const ws = randomUUID();
    await withWorkspace(client, ws, (tx) => tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'public', 'k1')", [ws]));
    const people = createPgPersonWriter(client);
    const visitor = { name: "Visitor", organisation: null, phone: null, email: `${randomUUID()}@example.test` };
    const viaForm = { via: "visitor_form" as const, ctx: { workspaceId: ws, clockOffsetDays: 0 } };
    const count = (table: string) =>
      withWorkspace(client, ws, async (tx) => Number(((await tx.query(`SELECT count(*) AS n FROM ${table} WHERE workspace_id = $1::uuid`, [ws])) as { rows: Row[] }).rows[0].n));

    await assert.rejects(
      () =>
        runner.run(ws, async () => {
          await people.ensure(ws, visitor, viaForm);
          assert.equal(await count("people"), 1, "the write is visible inside the transaction");
          throw new Error("submit failed after the person was written");
        }),
      /submit failed/,
    );
    assert.equal(await count("people"), 0);
    assert.equal(await count("identities"), 0);

    // Committed run: the same email on the second call is never attached or reused (CR-02 W3-C8, CR2-R34.1). It is a second
    // person without the email, with a pending match for /review, in the same transaction.
    const [a, b] = await runner.run(ws, async () => [await people.ensure(ws, visitor, viaForm), await people.ensure(ws, visitor, viaForm)]);
    assert.notEqual(a, b);
    assert.equal(await count("people"), 2);
    assert.equal(await count("identities"), 1);
    assert.equal(await count("review_items"), 1);

    // A run cannot span two workspaces.
    await assert.rejects(() => runner.run(ws, () => withWorkspace(client, randomUUID(), async () => undefined)), /cannot span two workspaces/);
  } finally {
    await pool.end();
  }
});

test("a receipt token is stored by hash and resolves through resolve_public_token without a workspace", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const { client } = txOf(pool);
    const ws = randomUUID(), receipt = randomUUID();
    await withWorkspace(client, ws, (tx) => tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, 'tokens', 'k1')", [ws]));
    const hash = hashToken(`tok-${randomUUID()}`);
    await issueReceiptToken(client, ws, receipt, hash);
    const resolver = createPgPublicResolver(pool);
    assert.deepEqual(await resolver.resolve("receipt", hash), { workspaceId: ws, targetId: receipt });
    assert.equal(await resolver.resolve("visitor_form", hash), null, "the kind must match");
    assert.equal(await resolver.resolve("receipt", hashToken(`other-${randomUUID()}`)), null);
  } finally {
    await pool.end();
  }
});
