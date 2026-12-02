// Members, roles and invites against a real Postgres (CR-01 task 52.2, original task 38; migration 0028): CR1-R51.2, CR1-R51.3
// (one masked audit row per change; the last owner can be neither demoted nor removed, enforced in SQL), AC-R1.4a (a
// single-use link valid 7 days, only its hash stored), AC-R1.5 (expired, used and revoked links are refused with the reason),
// AC-R25.4 (the invite is found through resolve_public_token, then read under RLS), AC-R1.3 (another workspace sees nothing).
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations 0001 to 0028 applied, a role that may SET ROLE ap_app and ap_web_login).
// DATA LEFT BEHIND: workspaces, users and audit rows stay (audit_log is append-only). Use a disposable database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { hashToken, newToken } from "../../src/platform/security/tokens.ts";
import { hashPassword } from "../../src/platform/auth/password.ts";
import { createPgMembersStore } from "../../src/views/admin-members-store.ts";
import { createPgInviteStore } from "../../src/views/invite-accept-store.ts";
import { createPgPublicResolver } from "../../src/views/public-store.ts";
import { inviteAction, memberAction, type AdminSession } from "../../src/views/admin-members.ts";
import { asRole, hasCode, openPool, skip, type Conn, type Pool } from "./pg-helpers.ts";

const CHEAP = { N: 1024, r: 8, p: 1 };

interface Ctx {
  pool: Pool;
  app: Pool;
  client: TxClient;
}

async function open(): Promise<Ctx> {
  const pool = await openPool(undefined, 8);
  const app = await openPool("ap_app", 8);
  // The production shape: every store call is one workspace transaction on its own connection (createPgTx).
  const client: TxClient = { query: () => Promise.reject(new Error("unscoped")), scoped: createPgTx(app as unknown as PgPool).client.scoped };
  return { pool, app, client };
}
const close = async (c: Ctx) => {
  await c.app.end();
  await c.pool.end();
};

const web = <T>(pool: Pool, fn: (q: Conn["query"]) => Promise<T>) => asRole(pool, "ap_web_login", null, fn);
const email = (tag: string) => `${tag}-${randomUUID().slice(0, 8)}@example.test`;

/** A real sign-up: a users row, a workspace and its owner member (auth_create_account, 0012). */
async function ownerWorkspace(c: Ctx, name = "admin-pg"): Promise<{ ws: string; owner: AdminSession; email: string; userId: string }> {
  const e = email("owner");
  const r = await web(c.pool, async (q) => (await q("SELECT user_id, workspace_id, member_id FROM auth_create_account($1, 'hash', $2, 'k1')", [e, name])).rows[0]);
  return { ws: String(r.workspace_id), owner: { workspaceId: String(r.workspace_id), memberId: String(r.member_id), role: "owner" }, email: e, userId: String(r.user_id) };
}

const inviteStore = (c: Ctx) =>
  createPgInviteStore({
    resolver: createPgPublicResolver({ query: (sql, params) => c.app.query(sql, params) }),
    app: c.client,
    login: { query: (sql, params) => web(c.pool, (q) => q(sql, params)) },
  });

/** Creates an invite through the owner action and returns the token from the fragment of the answer. */
async function invite(c: Ctx, owner: AdminSession, to: string, role: "owner" | "staff"): Promise<string> {
  const loc = await inviteAction(createPgMembersStore(c.client), owner, { action: "create", email: to, role }, newToken);
  const m = /#invite=([A-Za-z0-9_-]{22})$/.exec(loc);
  assert.ok(m, `invite answered ${loc}`);
  return m[1];
}

const revoke = (c: Ctx, owner: AdminSession, inviteId: string) => inviteAction(createPgMembersStore(c.client), owner, { action: "revoke", inviteId }, newToken);

const audit = (c: Ctx, ws: string, action: string) =>
  asRole(c.pool, "ap_app", ws, async (q) => (await q("SELECT actor, entity, entity_id, before, after FROM audit_log WHERE workspace_id = $1::uuid AND action = $2 ORDER BY created_at, id", [ws, action])).rows);

// ─── Invites ───

test("an invite stores only its hash, writes one masked member.invite row, and a sign-up through it joins once with the role", { skip }, async () => {
  const c = await open();
  try {
    const { ws, owner } = await ownerWorkspace(c, "Invite workspace");
    const to = email("staff");
    const token = await invite(c, owner, to, "staff");
    const hash = hashToken(token);

    const stored = await asRole(c.pool, "ap_app", ws, async (q) => ({
      tokens: (await q("SELECT token_hash, target_id, expires_at FROM public_tokens WHERE workspace_id = $1::uuid AND kind = 'invite'", [ws])).rows,
      invites: (await q("SELECT id, email, role, invited_by, expires_at, expires_at - created_at = interval '7 days' AS seven, row_to_json(i)::text AS raw FROM invites i WHERE workspace_id = $1::uuid", [ws])).rows,
    }));
    assert.equal(stored.tokens.length, 1);
    assert.deepEqual(stored.tokens[0].token_hash, hash);
    assert.equal(stored.tokens[0].expires_at, null, "the invite row holds the expiry");
    assert.equal(stored.invites.length, 1);
    const inv = stored.invites[0];
    assert.equal(String(stored.tokens[0].target_id), String(inv.id));
    assert.deepEqual([inv.email, inv.role, String(inv.invited_by), inv.seven], [to, "staff", owner.memberId, true]);
    assert.ok(!String(inv.raw).includes(token), "the token itself is stored nowhere");

    const inviteRows = await audit(c, ws, "member.invite");
    assert.equal(inviteRows.length, 1);
    assert.deepEqual(inviteRows[0].after, { email: "[masked]", role: "staff", expiresAt: (inv.expires_at as Date).toISOString() });
    assert.equal(inviteRows[0].actor, owner.memberId);
    assert.ok(!JSON.stringify(inviteRows).includes(to), "the audit row never holds the email");

    const store = inviteStore(c);
    assert.deepEqual({ ...(await store.lookup(hash)), expiresAt: undefined }, { state: "open", workspaceName: "Invite workspace", email: to, role: "staff", expiresAt: undefined, demo: false });

    const joined = await store.createAccount(hash, await hashPassword("a long enough phrase", CHEAP));
    assert.equal(joined.status, "joined");
    assert.ok(joined.userId);
    const creds = await web(c.pool, async (q) => (await q("SELECT user_id, workspace_id FROM auth_find_credentials($1)", [to])).rows[0]);
    assert.equal(String(creds.user_id), joined.userId);
    assert.equal(String(creds.workspace_id), ws, "the new account's home is the inviting workspace; no second workspace was made");

    const listed = await createPgMembersStore(c.client).list(ws);
    assert.deepEqual(listed.members.map((m) => [m.email, m.role]).sort(), [[to, "staff"], [listed.members.find((m) => m.id === owner.memberId)?.email ?? "", "owner"]].sort());
    assert.equal(listed.invites.length, 0, "a used invite is no longer open");
    assert.equal((await createPgMembersStore(c.client).summary(ws)).members, 2);

    const joinRows = await audit(c, ws, "member.join");
    assert.equal(joinRows.length, 1);
    const newMember = listed.members.find((m) => m.email === to)?.id;
    assert.equal(joinRows[0].actor, newMember);
    assert.equal(joinRows[0].entity_id, newMember);
    assert.deepEqual(joinRows[0].after, { role: "staff", inviteId: String(inv.id), newAccount: true });

    // Single use: the second try is refused as used, and the page says so.
    assert.deepEqual(await store.createAccount(hash, "hash"), { status: "used", userId: null });
    assert.equal(await store.accept(hash, String(joined.userId)), "used");
    assert.equal((await store.lookup(hash))?.state, "used");
    assert.equal(await store.lookup(hashToken("AbCdEfGhIjKlMnOpQrStUv")), null, "an unknown token names no invite");
  } finally {
    await close(c);
  }
});

test("an expired invite is refused as expired and creates nothing (AC-R1.5)", { skip }, async () => {
  const c = await open();
  try {
    const { ws, owner } = await ownerWorkspace(c);
    const to = email("late");
    const { token, hash } = newToken();
    await asRole(c.pool, "ap_app", ws, async (q) => {
      const id = String(
        (await q("INSERT INTO invites (workspace_id, created_at, email, role, invited_by, expires_at) VALUES ($1::uuid, now() - interval '8 days', $2, 'staff', $3::uuid, now() - interval '1 day') RETURNING id", [ws, to, owner.memberId])).rows[0].id,
      );
      await q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'invite', $3::uuid)", [ws, hash, id]);
    });
    const store = inviteStore(c);
    assert.equal((await store.lookup(hashToken(token)))?.state, "expired");
    assert.deepEqual(await store.createAccount(hash, "hash"), { status: "expired", userId: null });
    assert.equal((await web(c.pool, (q) => q("SELECT 1 FROM auth_find_credentials($1)", [to]))).rows.length, 0, "no account was made");
    assert.equal((await createPgMembersStore(c.client).list(ws)).invites.length, 0, "an expired invite drops off the open list");
    // The table refuses an expiry that is not 7 days after creation.
    await assert.rejects(
      () => asRole(c.pool, "ap_app", ws, (q) => q("INSERT INTO invites (workspace_id, email, role, invited_by, expires_at) VALUES ($1::uuid, $2, 'staff', $3::uuid, now() + interval '30 days')", [ws, email("long"), owner.memberId])),
      hasCode("23514"),
    );
  } finally {
    await close(c);
  }
});

test("a revoked invite is refused as revoked, writes one invite.revoke row, and cannot be revoked twice", { skip }, async () => {
  const c = await open();
  try {
    const { ws, owner } = await ownerWorkspace(c);
    const token = await invite(c, owner, email("revoked"), "owner");
    const members = createPgMembersStore(c.client);
    const [open1] = (await members.list(ws)).invites;
    assert.equal(open1.role, "owner");
    assert.equal(await revoke(c, owner, open1.id), "/admin?tab=members&done=revoked");
    assert.equal(await revoke(c, owner, open1.id), "/admin?tab=members&error=invite_gone");
    const rows = await audit(c, ws, "invite.revoke");
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].entity, rows[0].entity_id, rows[0].before, rows[0].after], ["invite", open1.id, { status: "open", role: "owner" }, { status: "revoked" }]);
    const store = inviteStore(c);
    assert.equal((await store.lookup(hashToken(token)))?.state, "revoked");
    assert.deepEqual(await store.createAccount(hashToken(token), "hash"), { status: "revoked", userId: null });
    // ap_app may set only revoked_at and revoked_by: acceptance is the definer's.
    await assert.rejects(() => asRole(c.pool, "ap_app", ws, (q) => q("UPDATE invites SET accepted_at = now(), accepted_by = $2::uuid WHERE id = $1::uuid", [open1.id, owner.memberId])), hasCode("42501"));
    await assert.rejects(() => asRole(c.pool, "ap_app", ws, (q) => q("DELETE FROM invites WHERE id = $1::uuid", [open1.id])), hasCode("42501"));
  } finally {
    await close(c);
  }
});

test("another workspace cannot see, revoke or write a workspace's invites, and member_emails stays in its own workspace", { skip }, async () => {
  const c = await open();
  try {
    const a = await ownerWorkspace(c, "A");
    const b = await ownerWorkspace(c, "B");
    const to = email("a-invitee");
    await invite(c, a.owner, to, "staff");
    const [inv] = (await createPgMembersStore(c.client).list(a.ws)).invites;
    const seenFromB = await asRole(c.pool, "ap_app", b.ws, async (q) => ({
      invites: (await q("SELECT id FROM invites WHERE id = $1::uuid OR email = $2", [inv.id, to])).rows,
      tokens: (await q("SELECT id FROM public_tokens WHERE target_id = $1::uuid", [inv.id])).rows,
      emails: (await q("SELECT email FROM member_emails()")).rows.map((r) => r.email),
    }));
    assert.deepEqual(seenFromB.invites, []);
    assert.deepEqual(seenFromB.tokens, []);
    assert.deepEqual(seenFromB.emails, [b.email], "B sees only its own member's email");
    assert.equal((await createPgMembersStore(c.client).list(b.ws)).invites.length, 0);
    assert.equal(await revoke(c, b.owner, inv.id), "/admin?tab=members&error=invite_gone", "B cannot revoke A's invite");
    assert.equal((await createPgMembersStore(c.client).list(a.ws)).invites.length, 1, "A's invite is still open");
    await assert.rejects(
      () => asRole(c.pool, "ap_app", b.ws, (q) => q("INSERT INTO invites (workspace_id, email, role, invited_by, expires_at) VALUES ($1::uuid, $2, 'owner', $3::uuid, now() + interval '7 days')", [a.ws, email("x"), a.owner.memberId])),
      hasCode("42501"),
    );
    assert.deepEqual(await asRole(c.pool, "ap_app", null, async (q) => (await q("SELECT email FROM member_emails()")).rows), [], "no workspace set, no emails");
    // ap_app cannot call the accept definers; they belong to the sign-in pool.
    await assert.rejects(() => asRole(c.pool, "ap_app", a.ws, (q) => q("SELECT * FROM accept_invite($1::bytea, $2::uuid)", [hashToken("x"), a.userId])), hasCode("42501"));
    await assert.rejects(() => asRole(c.pool, "ap_app", a.ws, (q) => q("SELECT * FROM invite_create_account($1::bytea, 'h')", [hashToken("x")])), hasCode("42501"));
  } finally {
    await close(c);
  }
});

test("an invite is refused for an existing member and while the same email has an open invite", { skip }, async () => {
  const c = await open();
  try {
    const { owner, email: ownerEmail } = await ownerWorkspace(c);
    const store = createPgMembersStore(c.client);
    assert.equal(await inviteAction(store, owner, { action: "create", email: ownerEmail, role: "staff" }, newToken), "/admin?tab=members&error=invite_member");
    const to = email("twice");
    await invite(c, owner, to, "staff");
    assert.equal(await inviteAction(store, owner, { action: "create", email: to, role: "owner" }, newToken), "/admin?tab=members&error=invite_open");
  } finally {
    await close(c);
  }
});

test("an existing account joins by sign-in only with the invited email, when it is in no other workspace, and never into a demo copy", { skip }, async () => {
  const c = await open();
  try {
    const a = await ownerWorkspace(c, "First");
    const b = await ownerWorkspace(c, "Second");
    const store = inviteStore(c);
    // Y joins A through a sign-up invite.
    const y = email("mover");
    const ya = hashToken(await invite(c, a.owner, y, "staff"));
    const yUser = String((await store.createAccount(ya, "hash")).userId);
    const yMember = (await createPgMembersStore(c.client).list(a.ws)).members.find((m) => m.email === y)?.id ?? "";

    // B invites Y while Y is still active in A: refused, because an account belongs to one workspace for now.
    const yb = hashToken(await invite(c, b.owner, y, "owner"));
    assert.equal(await store.accept(yb, yUser), "other_workspace");
    assert.equal(await store.accept(yb, a.userId), "wrong_account", "another account cannot use the invite");
    assert.equal((await store.lookup(yb))?.state, "open", "a refused accept leaves the invite open");

    // A removes Y; now Y can join B, and Y's sessions follow Y's home to B.
    assert.equal(await memberAction(createPgMembersStore(c.client), a.owner, { action: "remove", memberId: yMember }), "/admin?tab=members&done=removed");
    assert.equal(await store.accept(yb, yUser), "joined");
    const session = randomUUID().replaceAll("-", "");
    const resolved = await web(c.pool, async (q) => {
      await q("SELECT auth_create_session($1::uuid, $2, now() + interval '1 hour')", [yUser, session]);
      return (await q("SELECT workspace_id, role FROM auth_resolve_session($1, now())", [session])).rows;
    });
    assert.deepEqual(resolved.map((r) => [String(r.workspace_id), r.role]), [[b.ws, "owner"]]);
    const join = (await audit(c, b.ws, "member.join"))[0];
    assert.equal((join.after as { newAccount: boolean }).newAccount, false);

    // already_member: an invite for someone who is already active in the workspace (made around the owner action's check).
    const dup = newToken();
    await asRole(c.pool, "ap_app", b.ws, async (q) => {
      const id = String((await q("INSERT INTO invites (workspace_id, email, role, invited_by, expires_at) VALUES ($1::uuid, $2, 'staff', $3::uuid, now() + interval '7 days') RETURNING id", [b.ws, y, b.owner.memberId])).rows[0].id);
      await q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'invite', $3::uuid)", [b.ws, dup.hash, id]);
    });
    assert.equal(await store.accept(dup.hash, yUser), "already_member");

    // A demo copy takes only new accounts: its accounts are deleted with it after 24 hours.
    const demo = randomUUID();
    const demoOwner = randomUUID();
    await asRole(c.pool, "ap_app", demo, async (q) => {
      await q("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'Demo copy', 'k1', now() + interval '1 day')", [demo]);
      await q("INSERT INTO members (id, workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3::uuid, 'owner')", [demoOwner, demo, randomUUID()]);
    });
    const demoSession: AdminSession = { workspaceId: demo, memberId: demoOwner, role: "owner" };
    const removedFromA = email("demo-existing");
    const ra = hashToken(await invite(c, a.owner, removedFromA, "staff"));
    const raUser = String((await store.createAccount(ra, "hash")).userId);
    const raMember = (await createPgMembersStore(c.client).list(a.ws)).members.find((m) => m.email === removedFromA)?.id ?? "";
    await memberAction(createPgMembersStore(c.client), a.owner, { action: "remove", memberId: raMember });
    const intoDemo = hashToken(await invite(c, demoSession, removedFromA, "staff"));
    assert.equal((await store.lookup(intoDemo))?.demo, true);
    assert.equal(await store.accept(intoDemo, raUser), "demo_new_account_only");
    const fresh = hashToken(await invite(c, demoSession, email("demo-new"), "staff"));
    assert.equal((await store.createAccount(fresh, "hash")).status, "joined", "a new account may join a demo copy");
  } finally {
    await close(c);
  }
});

// ─── The last-owner guard ───

test("the last owner can be neither demoted nor removed, by the store or by direct SQL (CR1-R51.3)", { skip }, async () => {
  const c = await open();
  try {
    const { ws, owner } = await ownerWorkspace(c);
    const store = createPgMembersStore(c.client);
    assert.equal(await memberAction(store, owner, { action: "role", memberId: owner.memberId, role: "staff" }), "/admin?tab=members&error=last_owner");
    assert.equal(await memberAction(store, owner, { action: "remove", memberId: owner.memberId }), "/admin?tab=members&error=last_owner");
    for (const sql of [
      "UPDATE members SET role = 'staff' WHERE id = $1::uuid",
      "UPDATE members SET removed_at = now() WHERE id = $1::uuid",
      "DELETE FROM members WHERE id = $1::uuid",
    ]) {
      await assert.rejects(() => asRole(c.pool, "ap_app", ws, (q) => q(sql, [owner.memberId])), (e: unknown) => hasCode("23001")(e) && /at least one owner/.test(String((e as Error).message)), sql);
    }
    assert.equal((await audit(c, ws, "member.role_change")).length, 0, "a refused change writes no audit row");
    assert.equal((await audit(c, ws, "member.remove")).length, 0);

    // With a second owner, the first can step down; then the second is the last owner.
    const second = String((await asRole(c.pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner') RETURNING id", [ws, randomUUID()]))).rows[0].id);
    assert.equal(await memberAction(store, owner, { action: "role", memberId: owner.memberId, role: "staff" }), "/admin?tab=members&done=role_staff");
    const rows = await audit(c, ws, "member.role_change");
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].actor, rows[0].entity, rows[0].entity_id, rows[0].before, rows[0].after], [owner.memberId, "member", owner.memberId, { role: "owner" }, { role: "staff" }]);
    const secondSession: AdminSession = { workspaceId: ws, memberId: second, role: "owner" };
    assert.equal(await memberAction(store, secondSession, { action: "remove", memberId: second }), "/admin?tab=members&error=last_owner");
    assert.equal(await memberAction(store, secondSession, { action: "role", memberId: second, role: "staff" }), "/admin?tab=members&error=last_owner");

    // Removing a staff member keeps the row (history points at it) and writes one masked member.remove row.
    assert.equal(await memberAction(store, secondSession, { action: "remove", memberId: owner.memberId }), "/admin?tab=members&done=removed");
    assert.equal(await memberAction(store, secondSession, { action: "remove", memberId: owner.memberId }), "/admin?tab=members&error=not_found");
    const kept = await asRole(c.pool, "ap_app", ws, async (q) => (await q("SELECT role, removed_at IS NOT NULL AS removed FROM members WHERE id = $1::uuid", [owner.memberId])).rows);
    assert.deepEqual(kept, [{ role: "staff", removed: true }]);
    const removed = await audit(c, ws, "member.remove");
    assert.equal(removed.length, 1);
    assert.deepEqual([removed[0].actor, removed[0].before, removed[0].after], [second, { role: "staff", active: true }, { role: "staff", active: false }]);
    assert.deepEqual((await store.list(ws)).members.map((m) => m.id), [second]);
  } finally {
    await close(c);
  }
});

test("two owners demoting each other at the same moment: exactly one succeeds", { skip }, async () => {
  const c = await open();
  try {
    const { ws, owner } = await ownerWorkspace(c);
    const second = String((await asRole(c.pool, "ap_app", ws, (q) => q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner') RETURNING id", [ws, randomUUID()]))).rows[0].id);
    const c1 = await c.pool.connect();
    const c2 = await c.pool.connect();
    try {
      for (const k of [c1, c2]) {
        await k.query("BEGIN");
        await k.query("SET LOCAL ROLE ap_app");
        await k.query("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      }
      await c1.query("UPDATE members SET role = 'staff' WHERE id = $1::uuid", [owner.memberId]);
      // c2 waits on the trigger's lock until c1 commits, then sees that it would leave no owner.
      const second2 = c2.query("UPDATE members SET role = 'staff' WHERE id = $1::uuid", [second]).then(
        () => "ok",
        (e: unknown) => (hasCode("23001")(e) ? "refused" : `other: ${String(e)}`),
      );
      await new Promise((r) => setTimeout(r, 200));
      await c1.query("COMMIT");
      assert.equal(await second2, "refused");
      await c2.query("ROLLBACK");
    } finally {
      c1.release();
      c2.release();
    }
    const owners = await asRole(c.pool, "ap_app", ws, async (q) => (await q("SELECT id FROM members WHERE workspace_id = $1::uuid AND role = 'owner' AND removed_at IS NULL", [ws])).rows);
    assert.deepEqual(owners.map((r) => String(r.id)), [second]);
  } finally {
    await close(c);
  }
});

test("a removed member's session stops resolving at once", { skip }, async () => {
  const c = await open();
  try {
    const { ws, owner } = await ownerWorkspace(c);
    const to = email("leaver");
    const r = await inviteStore(c).createAccount(hashToken(await invite(c, owner, to, "staff")), "hash");
    const session = randomUUID().replaceAll("-", "");
    const resolve = () => web(c.pool, async (q) => (await q("SELECT role FROM auth_resolve_session($1, now())", [session])).rows);
    await web(c.pool, (q) => q("SELECT auth_create_session($1::uuid, $2, now() + interval '1 hour')", [r.userId, session]));
    assert.deepEqual(await resolve(), [{ role: "staff" }]);
    const member = (await createPgMembersStore(c.client).list(ws)).members.find((m) => m.email === to)?.id ?? "";
    await memberAction(createPgMembersStore(c.client), owner, { action: "remove", memberId: member });
    assert.deepEqual(await resolve(), []);
  } finally {
    await close(c);
  }
});

test("the demo purge deletes a copy's invites and its owner, past the last-owner guard", { skip }, async () => {
  const c = await open();
  try {
    const ws = randomUUID();
    const ownerId = randomUUID();
    const { hash } = newToken();
    await asRole(c.pool, "ap_app", ws, async (q) => {
      await q("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'expired demo', 'k1', now() - interval '1 minute')", [ws]);
      await q("INSERT INTO members (id, workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3::uuid, 'owner')", [ownerId, ws, randomUUID()]);
      const id = String((await q("INSERT INTO invites (workspace_id, email, role, invited_by, expires_at) VALUES ($1::uuid, 'gone@example.test', 'staff', $2::uuid, now() + interval '7 days') RETURNING id", [ws, ownerId])).rows[0].id);
      await q("INSERT INTO public_tokens (workspace_id, token_hash, kind, target_id) VALUES ($1::uuid, $2, 'invite', $3::uuid)", [ws, hash, id]);
    });
    const counts = (await asRole(c.pool, "ap_app", ws, (q) => q("SELECT purge_demo_workspace($1::uuid) AS counts", [ws]))).rows[0].counts as Record<string, number>;
    assert.equal(counts.invites, 1);
    assert.equal(counts.members, 1);
    assert.equal(counts.workspaces, 1);
    const left = await c.pool.query("SELECT (SELECT count(*) FROM invites WHERE workspace_id = $1::uuid) AS invites, (SELECT count(*) FROM members WHERE workspace_id = $1::uuid) AS members", [ws]);
    assert.deepEqual(left.rows[0], { invites: "0", members: "0" });
  } finally {
    await close(c);
  }
});
