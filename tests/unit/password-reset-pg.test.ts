// Password reset against a real Postgres (CR-02 task W2-A6; migration 0043): CR2-R18.1 (a mailed link through the account mail
// port, the same answer for every address), CR2-R18.2 (an owner's link for a member, never for themselves; an Operator's
// link for an owner with exactly one ops_audit row), CR2-R18.3 (hashes only, 30 minutes, once, every issue, mail and use
// audited, every session ended), CR2-R18.4 (the Simulator outbox carries the mail end to end), CR2-P1 (account mail only to
// an account's own address). The stores run as the roles production uses: ap_web_login and ap_ops.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces, users and audit rows (append-only). Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asRole, hasCode, openPool, skip, type Conn, type Pool } from "./pg-helpers.ts";
import { addOperator, rolledBack } from "./ops-pg-fixtures.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { createRateLimiter } from "../../src/platform/security/rate-limit.ts";
import { hashSessionToken, newSession } from "../../src/platform/auth/session.ts";
import { createPgOpsResetStore, createPgResetStore } from "../../src/platform/auth/reset-pg.ts";
import { handleIssueMemberReset, handleResetRequest, handleResetUse, issueOwnerResetLink, newResetToken } from "../../src/platform/auth/reset.ts";
import { createSimulatorAccountMail } from "../../src/platform/account-mail/simulator.ts";
import { configureAccountMail } from "../../src/platform/account-mail/sender.ts";
import { sendAccountMail } from "../../src/platform/account-mail/contracts.ts";
import { verifyPassword } from "../../src/platform/auth/password.ts";

const CHEAP = { N: 1024, r: 8, p: 1 };
const NEW_PASSWORD = ["a new", "long enough", "phrase"].join(" ");
const email = (tag: string) => `${tag}-${randomUUID().slice(0, 8)}@example.test`;
const web = <T>(pool: Pool, fn: (q: Conn["query"]) => Promise<T>) => asRole(pool, "ap_web_login", null, fn);
const login = (pool: Pool) => ({ query: (sql: string, params?: unknown[]) => web(pool, (q) => q(sql, params)) });
const open = () => createRateLimiter(1000, 60_000, () => 0);

interface Account {
  ws: string;
  userId: string;
  memberId: string;
  email: string;
}

async function owner(pool: Pool, name = "reset-pg"): Promise<Account> {
  const e = email("owner");
  const r = (await web(pool, (q) => q("SELECT user_id, workspace_id, member_id FROM auth_create_account($1, 'scrypt$x', $2, 'k1')", [e, name]))).rows[0];
  return { ws: String(r.workspace_id), userId: String(r.user_id), memberId: String(r.member_id), email: e };
}

/** A second account in the same workspace, with the given role. */
async function member(pool: Pool, ws: string, role: "owner" | "staff"): Promise<Account> {
  const e = email(role);
  const userId = randomUUID();
  await pool.query("INSERT INTO users (id, email, password_hash, home_workspace_id) VALUES ($1::uuid, $2, 'scrypt$x', $3::uuid)", [userId, e, ws]);
  const m = (await pool.query("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3) RETURNING id", [ws, userId, role])).rows[0];
  return { ws, userId, memberId: String(m.id), email: e };
}

async function signedIn(pool: Pool, a: Account): Promise<string> {
  const s = newSession(new Date(Date.UTC(2100, 0, 1)));
  await web(pool, (q) => q("SELECT auth_create_session($1::uuid, $2::text, $3::timestamptz)", [a.userId, s.tokenHash, s.expiresAt.toISOString()]));
  return s.token;
}

const sessions = async (pool: Pool, userId: string): Promise<number> => Number((await pool.query("SELECT count(*) AS n FROM sessions WHERE user_id = $1::uuid", [userId])).rows[0].n);
const audit = async (pool: Pool, ws: string, action: string) =>
  (await pool.query("SELECT actor, entity_id, after FROM audit_log WHERE workspace_id = $1::uuid AND action = $2 ORDER BY created_at, id", [ws, action])).rows;
const outbox = async (pool: Pool, to: string) => (await pool.query("SELECT kind, subject, body FROM account_mail_outbox WHERE to_address = $1 ORDER BY created_at, id", [to])).rows;
const tokenFrom = (body: unknown): string => {
  const m = /\/reset\/([A-Za-z0-9_-]{43})\n/.exec(String(body));
  assert.ok(m, "the mail carries the link");
  return m[1];
};

test("CR2-R18.1, CR2-R18.4: Forgot password stores only a hash, mails through the Simulator outbox, audits the request and the mail, and answers the same for an unknown address", { skip }, async () => {
  const pool = await openPool(undefined, 8);
  try {
    const a = await owner(pool);
    configureAccountMail(createSimulatorAccountMail(login(pool)));
    const tasks: Promise<void>[] = [];
    const deps = {
      store: createPgResetStore(login(pool)),
      mail: { kind: "simulator" as const, send: sendAccountMail },
      limiter: open(),
      emailLimiter: open(),
      baseUrl: "https://app.example.test",
      defer: (t: Promise<void>) => void tasks.push(t),
    };
    const known = await handleResetRequest(deps, { form: { email: a.email.toUpperCase() }, ip: "198.51.100.7" });
    const unknown = await handleResetRequest(deps, { form: { email: email("nobody") }, ip: "198.51.100.7" });
    assert.deepEqual(known, unknown, "the same answer whether or not the address has an account");
    assert.equal(known.location, "/reset/request?done=sent_simulated");
    await Promise.all(tasks);

    const mails = await outbox(pool, a.email);
    assert.equal(mails.length, 1);
    assert.equal(mails[0].kind, "password_reset");
    const token = tokenFrom(mails[0].body);
    assert.match(String(mails[0].body), /^Someone asked to reset/);
    assert.ok(String(mails[0].body).includes(`https://app.example.test/reset/${token}`), "the link uses APP_BASE_URL");

    const rows = (await pool.query("SELECT token_hash, delivery, extract(epoch FROM expires_at - created_at)::int AS life, used_at FROM password_reset_tokens WHERE user_id = $1::uuid", [a.userId])).rows;
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].token_hash, hashToken(token), "only the SHA-256 of the token is stored");
    assert.equal(rows[0].delivery, "mail");
    assert.equal(rows[0].life, 30 * 60);

    const requested = await audit(pool, a.ws, "password.reset_requested");
    assert.equal(requested.length, 1);
    assert.equal(requested[0].actor, "system", "anyone may ask, so the request is not put on the member");
    assert.equal(requested[0].entity_id, a.memberId);
    assert.ok(!JSON.stringify(requested[0]).includes(a.email), "the audit row holds no email");
    const mailed = await audit(pool, a.ws, "password.reset_mailed");
    assert.equal(mailed.length, 1);
    assert.equal((mailed[0].after as { sender: string }).sender, "simulator");
    assert.ok(!JSON.stringify(mailed[0]).includes(token), "the audit row holds no token");

    // At most 3 mailed links per account in 30 minutes: the 4th request stores nothing but answers the same.
    for (let i = 0; i < 3; i++) await handleResetRequest(deps, { form: { email: a.email }, ip: "198.51.100.7" });
    await Promise.all(tasks);
    assert.equal((await outbox(pool, a.email)).length, 3);
  } finally {
    configureAccountMail(null);
    await pool.end();
  }
});

test("CR2-R18.3: a link sets the password once, voids the other links, ends every session and is audited; an expired link is refused", { skip }, async () => {
  const pool = await openPool(undefined, 8);
  try {
    const a = await owner(pool);
    const store = createPgResetStore(login(pool));
    const first = newResetToken();
    const second = newResetToken();
    assert.ok(await store.request(a.email, first.hash));
    assert.ok(await store.request(a.email, second.hash));
    await signedIn(pool, a);
    await signedIn(pool, a);
    assert.equal(await sessions(pool, a.userId), 2);
    assert.deepEqual(await store.status(first.hash), { status: "open", email: a.email });

    const deps = { store, limiter: open(), params: CHEAP };
    const r = await handleResetUse(deps, { form: { token: first.token, password: NEW_PASSWORD }, ip: "198.51.100.8" });
    assert.equal(r.location, "/signin?notice=password_reset");
    assert.match(r.setCookie ?? "", /Max-Age=0/, "this browser is signed out");
    assert.equal(await sessions(pool, a.userId), 0, "every session of the account ended");
    const stored = String((await pool.query("SELECT password_hash FROM users WHERE id = $1::uuid", [a.userId])).rows[0].password_hash);
    assert.equal(await verifyPassword(NEW_PASSWORD, stored), true);

    assert.deepEqual(await store.status(first.hash), { status: "used", email: null }, "once");
    assert.deepEqual(await store.status(second.hash), { status: "used", email: null }, "the other open link stopped working");
    assert.equal(await store.use(first.hash, stored), "used");
    // A mail outcome that arrives after the link was used is still recorded.
    const firstId = String((await pool.query("SELECT id FROM password_reset_tokens WHERE token_hash = $1", [first.hash])).rows[0].id);
    await store.mailed(firstId, "simulator", true);
    assert.equal((await audit(pool, a.ws, "password.reset_mailed")).length, 1);
    const again = await handleResetUse(deps, { form: { token: second.token, password: NEW_PASSWORD }, ip: "198.51.100.8" });
    assert.equal(again.location, `/reset/${second.token}`, "a dead link is sent back to its page, which says why");
    const used = await audit(pool, a.ws, "password.reset");
    assert.equal(used.length, 1);
    assert.deepEqual(used[0].after, { resetId: (await pool.query("SELECT id FROM password_reset_tokens WHERE token_hash = $1", [first.hash])).rows[0].id, delivery: "mail", issuedBy: null, sessionsEnded: 2 });

    const late = newResetToken();
    assert.ok(await store.request(email("x"), late.hash) === null, "an unknown address stores nothing");
    const b = await owner(pool);
    assert.ok(await store.request(b.email, late.hash));
    await pool.query("UPDATE password_reset_tokens SET created_at = created_at - interval '31 minutes', expires_at = expires_at - interval '31 minutes' WHERE token_hash = $1", [late.hash]);
    assert.deepEqual(await store.status(late.hash), { status: "expired", email: null });
    assert.equal(await store.use(late.hash, stored), "expired");
    assert.deepEqual(await store.status(newResetToken().hash), { status: "unknown", email: null });
    await assert.rejects(store.use(newResetToken().hash, "plain text"), hasCode("22023"), "only a scrypt hash is stored");
    await assert.rejects(
      pool.query("UPDATE password_reset_tokens SET expires_at = created_at + interval '2 hours' WHERE token_hash = $1", [late.hash]),
      hasCode("23514"),
      "30 minutes is a table check",
    );
  } finally {
    await pool.end();
  }
});

test("CR2-R18.2: an owner makes a link for a member, never for themselves; staff and other workspaces are refused; the issue is audited", { skip }, async () => {
  const pool = await openPool(undefined, 8);
  try {
    const a = await owner(pool);
    const staff = await member(pool, a.ws, "staff");
    const other = await owner(pool, "reset-pg-other");
    const ownerHash = hashSessionToken(await signedIn(pool, a));
    const staffHash = hashSessionToken(await signedIn(pool, staff));
    const store = createPgResetStore(login(pool));
    const deps = { store };

    const loc = await handleIssueMemberReset(deps, { role: "owner", memberId: a.memberId }, ownerHash, { memberId: staff.memberId });
    const m = /^\/admin\?tab=members&done=reset_link#reset=([A-Za-z0-9_-]{43})$/.exec(loc);
    assert.ok(m, loc);
    assert.deepEqual(await store.status(hashToken(m[1])), { status: "open", email: staff.email });
    const row = (await pool.query("SELECT delivery, issued_by_user, issued_by_operator FROM password_reset_tokens WHERE token_hash = $1", [hashToken(m[1])])).rows[0];
    assert.deepEqual(row, { delivery: "issued", issued_by_user: a.userId, issued_by_operator: null });
    const issued = await audit(pool, a.ws, "member.reset_link");
    assert.equal(issued.length, 1);
    assert.equal(issued[0].actor, a.memberId);
    assert.equal(issued[0].entity_id, staff.memberId);
    assert.ok(!JSON.stringify(issued[0]).includes(m[1]), "the audit row holds no token");

    // The SQL checks again, whatever the caller claims.
    assert.equal(await store.issueForMember(ownerHash, a.memberId, newResetToken().hash), "self");
    assert.equal(await store.issueForMember(staffHash, a.memberId, newResetToken().hash), "not_owner");
    assert.equal(await store.issueForMember(ownerHash, other.memberId, newResetToken().hash), "not_found");
    assert.equal(await store.issueForMember(hashSessionToken(newSession(new Date()).token), staff.memberId, newResetToken().hash), "not_owner");
    assert.equal(await handleIssueMemberReset(deps, { role: "owner", memberId: a.memberId }, ownerHash, { memberId: a.memberId }), "/admin?tab=members&error=reset_self");
    assert.equal((await audit(pool, a.ws, "member.reset_link")).length, 1, "refusals write nothing");
    const issuedBefore = 1;

    // One open issued link per member: a new one replaces the earlier one.
    const second = await handleIssueMemberReset(deps, { role: "owner", memberId: a.memberId }, ownerHash, { memberId: staff.memberId });
    const token2 = /#reset=([A-Za-z0-9_-]{43})$/.exec(second)?.[1] ?? "";
    assert.equal((await store.status(hashToken(m[1]))).status, "used", "the earlier link was replaced");
    assert.equal((await store.status(hashToken(token2))).status, "open");

    // A link stops working when its owner is no longer an owner there.
    const coOwner = await member(pool, a.ws, "owner");
    const coHash = hashSessionToken(await signedIn(pool, coOwner));
    const byCo = /#reset=([A-Za-z0-9_-]{43})$/.exec(await handleIssueMemberReset(deps, { role: "owner", memberId: coOwner.memberId }, coHash, { memberId: staff.memberId }))?.[1] ?? "";
    assert.equal((await store.status(hashToken(byCo))).status, "open");
    await pool.query("UPDATE members SET role = 'staff' WHERE id = $1::uuid", [coOwner.memberId]);
    assert.equal((await store.status(hashToken(byCo))).status, "unknown", "the issuer lost the owner role");
    assert.equal(await store.use(hashToken(byCo), "scrypt$x"), "unknown");
    const third = /#reset=([A-Za-z0-9_-]{43})$/.exec(await handleIssueMemberReset(deps, { role: "owner", memberId: a.memberId }, ownerHash, { memberId: staff.memberId }))?.[1] ?? "";
    m[1] = third;

    // The member uses it: the audit row says an owner issued it.
    const r = await handleResetUse({ store, limiter: open(), params: CHEAP }, { form: { token: m[1], password: NEW_PASSWORD }, ip: "198.51.100.9" });
    assert.equal(r.location, "/signin?notice=password_reset");
    const used = await audit(pool, a.ws, "password.reset");
    assert.equal((used[0].after as { issuedBy: string }).issuedBy, "owner");
    assert.equal(used[0].actor, staff.memberId);
    assert.equal((await audit(pool, a.ws, "member.reset_link")).length, issuedBefore + 3, "every issue is audited");
  } finally {
    await pool.end();
  }
});

test("CR2-R18.2, CR1-P12: an Operator makes a link for a workspace owner with exactly one ops_audit row; wrong email, demo copy and a disabled Operator are refused", { skip }, async () => {
  const pool = await openPool(undefined, 8);
  try {
    const a = await owner(pool);
    const staff = await member(pool, a.ws, "staff");
    const demoWs = randomUUID();
    await pool.query("INSERT INTO workspaces (id, name, signing_key_id, demo_expires_at) VALUES ($1::uuid, 'reset-pg-demo', 'k1', now() + interval '1 day')", [demoWs]);
    const demo = await member(pool, demoWs, "owner");
    await rolledBack(pool, async (q) => {
      const op = await addOperator(q);
      const off = await addOperator(q, { disabled: true });
      await q("SET LOCAL ROLE ap_ops");
      const ops = createPgOpsResetStore({ query: (sql, params) => q(sql, params) });
      const ok = await issueOwnerResetLink(ops, op, { workspaceId: a.ws, email: ` ${a.email.toUpperCase()} ` });
      assert.equal(ok.ok, true);
      if (!ok.ok) return;
      const refusals = [
        [{ workspaceId: a.ws, email: staff.email }, op, "reset_not_owner"],
        [{ workspaceId: a.ws, email: "not an email" }, op, "reset_email"],
        [{ workspaceId: demo.ws, email: demo.email }, op, "reset_demo"],
        [{ workspaceId: randomUUID(), email: a.email }, op, "no_workspace"],
        [{ workspaceId: a.ws, email: a.email }, off, "not_operator"],
      ] as const;
      for (const [form, who, code] of refusals) {
        // A refusal raises in SQL, which aborts the transaction: each one runs in its own savepoint.
        await q("SAVEPOINT s");
        const r = await issueOwnerResetLink(ops, who, form);
        await q("ROLLBACK TO SAVEPOINT s");
        assert.deepEqual(r, { ok: false, code }, code);
      }
      await q("RESET ROLE");
      const rows = (await q("SELECT action, target_kind, target_id, after FROM ops_audit WHERE operator_id = $1::uuid", [op])).rows;
      assert.equal(rows.length, 1, "exactly one ops_audit row, and none for the refusals");
      assert.equal(rows[0].action, "password_reset_issued");
      assert.deepEqual([rows[0].target_kind, rows[0].target_id], ["workspace", a.ws]);
      assert.ok(!JSON.stringify(rows[0]).includes(a.email), "no person's data in ops_audit");
      const t = (await q("SELECT delivery, issued_by_operator, user_id FROM password_reset_tokens WHERE token_hash = $1", [hashToken(ok.token)])).rows[0];
      assert.deepEqual(t, { delivery: "issued", issued_by_operator: op, user_id: a.userId });
      const status = async () => (await q("SELECT status FROM auth_password_reset_status($1::bytea)", [hashToken(ok.token)])).rows[0]?.status;
      assert.equal(await status(), "open");
      await q("UPDATE operators SET disabled = true WHERE id = $1::uuid", [op]);
      assert.equal(await status(), "unknown", "a disabled Operator's link stops working");
    });
  } finally {
    await pool.end();
  }
});

test("CR2-P1, D1: the outbox takes mail only for an account's own address, sweeps day-old rows, and no app role can read the new tables", { skip }, async () => {
  const pool = await openPool(undefined, 8);
  try {
    const a = await owner(pool);
    const sim = createSimulatorAccountMail(login(pool));
    await assert.rejects(sim.send({ kind: "password_reset", to: email("stranger"), subject: "s", text: "t" }), hasCode("22023"), "not an account's address");
    await pool.query("INSERT INTO account_mail_outbox (to_address, kind, subject, body, created_at) VALUES ($1, 'password_reset', 'old', 'old', now() - interval '2 days')", [a.email]);
    await sim.send({ kind: "password_reset", to: a.email, subject: "s", text: "t" });
    assert.deepEqual((await outbox(pool, a.email)).map((r) => r.subject), ["s"], "rows older than a day are swept on the next write");

    await rolledBack(pool, async (q, fails) => {
      for (const role of ["ap_app", "ap_web_login", "ap_ops"]) {
        await q(`SET LOCAL ROLE ${role}`);
        await fails("SELECT * FROM password_reset_tokens", [], "42501");
        await fails("SELECT * FROM account_mail_outbox", [], "42501");
        await fails("INSERT INTO account_mail_outbox (to_address, kind, subject, body) VALUES ('a@example.test', 'password_reset', 's', 't')", [], "42501");
        await q("RESET ROLE");
      }
      await q("SET LOCAL ROLE ap_app");
      await fails("SELECT * FROM auth_request_password_reset('a@example.test', '\\x00'::bytea)", [], "42501");
      await fails("SELECT * FROM auth_use_password_reset('\\x00'::bytea, 'scrypt$x')", [], "42501");
      await fails("SELECT * FROM auth_issue_member_reset('x', gen_random_uuid(), '\\x00'::bytea)", [], "42501");
      await q("RESET ROLE");
      await q("SET LOCAL ROLE ap_ops");
      await fails("SELECT * FROM auth_issue_member_reset('x', gen_random_uuid(), '\\x00'::bytea)", [], "42501");
      await q("RESET ROLE");
      for (const role of ["ap_web_login", "ap_app"]) {
        await q(`SET LOCAL ROLE ${role}`);
        await fails("SELECT * FROM ops_issue_owner_reset(gen_random_uuid(), 'a@example.test', '\\x00'::bytea, gen_random_uuid())", [], "42501");
        await q("RESET ROLE");
      }
      await q("SET LOCAL ROLE ap_web_login");
      await fails("SELECT password_reset_issuer_ok(NULL, NULL, NULL)", [], "42501");
      await q("RESET ROLE");
    });

    // The Operator's definer reads an account's id, email and home workspace, never its password hash.
    const col = async (c: string) => (await pool.query("SELECT has_column_privilege('ap_ops_definer', 'users', $1, 'SELECT') AS ok", [c])).rows[0]?.ok;
    assert.deepEqual([await col("id"), await col("email"), await col("home_workspace_id"), await col("password_hash")], [true, true, true, false]);

    // A demo copy's purge deletes its users; their links go with them.
    const fk = (await pool.query("SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = 'password_reset_tokens'::regclass AND contype = 'f' AND confrelid = 'users'::regclass ORDER BY conname")).rows;
    assert.deepEqual(fk.map((r) => r.confdeltype), ["c", "c"]);
  } finally {
    await pool.end();
  }
});
