// Email and password sign-in (task 11.1; AC-R1.1a, AC-R1.1b, AC-R33.7, AC-R35.1). Fake store; no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { DEFAULT_PARAMS, hashPassword, needsRehash, parseHash, verifyPassword } from "../../src/platform/auth/password.ts";
import { SESSION_COOKIE, SESSION_DAYS, clearSessionCookie, hashSessionToken, sessionCookie, tokenFromCookieHeader, type SessionInfo } from "../../src/platform/auth/session.ts";
import { AuthRefusal, EmailTaken, REFUSAL_MESSAGES, SIGNIN_REFUSAL, currentSession, signIn, signOut, signUp, type AuthStore, type NewAccount } from "../../src/platform/auth/signup.ts";
import { PAGE_MESSAGES, handleSignIn, handleSignOut, handleSignUp, isSameOrigin, messageForCode } from "../../src/platform/auth/handlers.ts";
import { createRateLimiter } from "../../src/platform/security/rate-limit.ts";
import { createPgAuthStore } from "../../src/platform/auth/pg-store.ts";

const CHEAP = { N: 16, r: 8, p: 1 };
const NOW = new Date("2026-12-08T10:00:00Z");

interface FakeUser { id: string; email: string; hash: string; workspaceId: string }
function fakeStore() {
  const users: FakeUser[] = [];
  const workspaces: { id: string; name: string; signingKeyId: string }[] = [];
  const members: { id: string; workspaceId: string; userId: string; role: "owner" | "staff" }[] = [];
  const sessions = new Map<string, { userId: string; expiresAt: Date }>();
  const rehashes: string[] = [];
  let n = 0;
  const store: AuthStore = {
    async createAccount(a: NewAccount) {
      if (users.some((u) => u.email === a.email)) throw new EmailTaken();
      const workspaceId = `w${++n}`, userId = `u${n}`, memberId = `m${n}`;
      workspaces.push({ id: workspaceId, name: a.workspaceName, signingKeyId: a.signingKeyId });
      users.push({ id: userId, email: a.email, hash: a.passwordHash, workspaceId });
      members.push({ id: memberId, workspaceId, userId, role: "owner" });
      sessions.set(a.sessionHash, { userId, expiresAt: a.sessionExpiresAt });
      return { userId, workspaceId, memberId };
    },
    async findCredentials(email) {
      const u = users.find((x) => x.email === email);
      return u ? { userId: u.id, workspaceId: u.workspaceId, passwordHash: u.hash } : null;
    },
    async createSession(userId, tokenHash, expiresAt) { sessions.set(tokenHash, { userId, expiresAt }); },
    async updatePasswordHash(userId, hash) { rehashes.push(userId); users.find((u) => u.id === userId)!.hash = hash; },
    async resolveSession(tokenHash, now): Promise<SessionInfo | null> {
      const s = sessions.get(tokenHash);
      if (!s || s.expiresAt <= now) return null;
      const u = users.find((x) => x.id === s.userId)!;
      const m = members.find((x) => x.userId === u.id)!;
      return { userId: u.id, workspaceId: u.workspaceId, memberId: m.id, role: m.role };
    },
    async deleteSession(tokenHash) { sessions.delete(tokenHash); },
  };
  return { store, users, workspaces, members, sessions, rehashes };
}
const deps = (store: AuthStore) => ({ store, now: () => NOW, params: CHEAP });

// ---- password hashing

test("password hash is scrypt with memory-hard defaults and a fresh salt each time", async () => {
  assert.ok(128 * DEFAULT_PARAMS.N * DEFAULT_PARAMS.r >= 64 * 1024 * 1024, "at least 64 MiB per hash");
  assert.ok(DEFAULT_PARAMS.N >= 2 ** 16 && DEFAULT_PARAMS.r >= 8 && DEFAULT_PARAMS.p >= 2);
  const a = await hashPassword("correct horse battery", DEFAULT_PARAMS);
  const b = await hashPassword("correct horse battery", CHEAP);
  assert.match(a, /^scrypt\$65536\$8\$2\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(a.split("$")[4], b.split("$")[4]);
  assert.ok(!a.includes("correct horse"));
  assert.equal(await verifyPassword("correct horse battery", a), true);
});

test("verifyPassword accepts the right password and refuses a wrong one or a malformed hash", async () => {
  const h = await hashPassword("a long enough phrase", CHEAP);
  assert.equal(await verifyPassword("a long enough phrase", h), true);
  assert.equal(await verifyPassword("a long enough phrasf", h), false);
  assert.equal(await verifyPassword("", h), false);
  for (const bad of ["", "plain", "bcrypt$1$2$3$4$5", "scrypt$16$8$1$AAAA$AAAA"]) assert.equal(await verifyPassword("x", bad), false);
});

test("a stored hash that asks for too much work is rejected before any scrypt call", () => {
  const ok = "scrypt$16$8$1$" + Buffer.alloc(16).toString("base64") + "$" + Buffer.alloc(32).toString("base64");
  assert.ok(parseHash(ok));
  assert.equal(parseHash(ok.replace("$16$", "$1073741824$")), null);
  assert.equal(parseHash(ok.replace("$16$", "$17$")), null, "N must be a power of two");
  assert.equal(parseHash(ok.replace("$8$1$", "$64$1$")), null);
  assert.equal(parseHash(ok.replace("$8$1$", "$8$64$")), null);
});

test("needsRehash is true for weaker parameters only", async () => {
  assert.equal(needsRehash(await hashPassword("x".repeat(12), CHEAP)), true);
  assert.equal(needsRehash(await hashPassword("x".repeat(12), CHEAP), CHEAP), false);
  assert.equal(needsRehash("garbage"), true);
});

// ---- sign-up

test("sign-up creates the account, a Workspace and an owner Member, and a session (AC-R1.1a)", async () => {
  const f = fakeStore();
  const r = await signUp(deps(f.store), { email: "  Asha@Example.COM ", password: "a long enough phrase", workspaceName: " Asha Trading " });
  assert.equal(f.users.length, 1);
  assert.equal(f.users[0].email, "asha@example.com");
  assert.deepEqual(f.workspaces.map((w) => w.name), ["Asha Trading"]);
  assert.deepEqual(f.members.map((m) => m.role), ["owner"]);
  assert.equal(f.members[0].userId, f.users[0].id);
  assert.equal(f.members[0].workspaceId, f.workspaces[0].id);
  assert.equal(r.workspaceId, f.users[0].workspaceId);
  assert.ok(!f.users[0].hash.includes("a long enough"), "only a hash is stored");
  assert.ok(await verifyPassword("a long enough phrase", f.users[0].hash));
  assert.equal(r.session.expiresAt.getTime() - NOW.getTime(), SESSION_DAYS * 86_400_000);
  assert.ok(f.sessions.has(hashSessionToken(r.session.token)), "the stored key is the hash");
  assert.ok(![...f.sessions.keys()].includes(r.session.token), "the token itself is never stored");
});

test("sign-up uses a default workspace name and refuses bad input with a reason", async () => {
  const f = fakeStore();
  await signUp(deps(f.store), { email: "a@b.co", password: "0123456789" });
  assert.equal(f.workspaces[0].name, "My workspace");
  const cases: [Record<string, unknown>, string][] = [
    [{ email: "nope", password: "0123456789" }, "email"],
    [{ email: "a@b.co", password: "short" }, "password_short"],
    [{ email: "a@b.co", password: "x".repeat(129) }, "password_long"],
    [{ email: "c@b.co", password: "0123456789", workspaceName: "w".repeat(81) }, "workspace_name"],
    [{ email: "A@B.co", password: "0123456789" }, "email_taken"],
    [{ email: undefined, password: undefined }, "email"],
  ];
  for (const [input, code] of cases) {
    await assert.rejects(signUp(deps(f.store), input), (e: unknown) => e instanceof AuthRefusal && e.code === code && e.message === REFUSAL_MESSAGES[code as keyof typeof REFUSAL_MESSAGES]);
  }
  assert.equal(f.users.length, 1);
});

// ---- sign-in

test("sign-in with the right password gives a session for the user's workspace", async () => {
  const f = fakeStore();
  const up = await signUp(deps(f.store), { email: "a@b.co", password: "a long enough phrase" });
  const r = await signIn(deps(f.store), { email: "A@b.co", password: "a long enough phrase" });
  assert.equal(r.workspaceId, up.workspaceId);
  const s = await currentSession(deps(f.store), r.session.token);
  assert.deepEqual(s, { userId: up.userId, workspaceId: up.workspaceId, memberId: up.memberId, role: "owner" });
});

test("a wrong password, an unknown email and a bad email are refused the same way (AC-R1.1b)", async () => {
  const f = fakeStore();
  await signUp(deps(f.store), { email: "a@b.co", password: "a long enough phrase" });
  const refusals: AuthRefusal[] = [];
  for (const input of [
    { email: "a@b.co", password: "wrong wrong wrong" },
    { email: "nobody@b.co", password: "a long enough phrase" },
    { email: "not an email", password: "a long enough phrase" },
    { email: "a@b.co", password: undefined },
    { email: "a@b.co", password: "x".repeat(5000) },
  ]) {
    try {
      await signIn(deps(f.store), input);
      assert.fail("should refuse");
    } catch (e) {
      assert.ok(e instanceof AuthRefusal);
      refusals.push(e);
    }
  }
  assert.ok(refusals.every((e) => e.code === "credentials" && e.message === SIGNIN_REFUSAL));
  assert.equal(f.sessions.size, 1, "only the sign-up session exists");
});

test("a sign-in with an older hash replaces it with the current parameters", async () => {
  const f = fakeStore();
  await signUp(deps(f.store), { email: "a@b.co", password: "a long enough phrase" });
  const stronger = { N: 32, r: 8, p: 1 };
  await signIn({ store: f.store, now: () => NOW, params: stronger }, { email: "a@b.co", password: "a long enough phrase" });
  assert.equal(f.rehashes.length, 1);
  assert.equal(parseHash(f.users[0].hash)!.N, 32);
  await signIn({ store: f.store, now: () => NOW, params: stronger }, { email: "a@b.co", password: "a long enough phrase" });
  assert.equal(f.rehashes.length, 1, "no second rehash");
});

test("sessions expire and sign-out removes them", async () => {
  const f = fakeStore();
  const up = await signUp(deps(f.store), { email: "a@b.co", password: "a long enough phrase" });
  assert.ok(await currentSession(deps(f.store), up.session.token));
  const later = { ...deps(f.store), now: () => new Date(NOW.getTime() + (SESSION_DAYS + 1) * 86_400_000) };
  assert.equal(await currentSession(later, up.session.token), null);
  assert.equal(await currentSession(deps(f.store), null), null);
  assert.equal(await currentSession(deps(f.store), "unknown"), null);
  await signOut(deps(f.store), up.session.token);
  assert.equal(await currentSession(deps(f.store), up.session.token), null);
  await signOut(deps(f.store), null);
});

// ---- cookie

test("session cookie is HttpOnly, Secure and SameSite, and the header parser takes only a well-formed token", async () => {
  const f = fakeStore();
  const up = await signUp(deps(f.store), { email: "a@b.co", password: "a long enough phrase" });
  const c = sessionCookie(up.session.token, up.session.expiresAt);
  for (const attr of [`${SESSION_COOKIE}=${up.session.token}`, "HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(c.includes(attr), attr);
  assert.equal(tokenFromCookieHeader(`a=b; ${SESSION_COOKIE}=${up.session.token}; c=d`), up.session.token);
  assert.equal(tokenFromCookieHeader(`${SESSION_COOKIE}=short`), null);
  assert.equal(tokenFromCookieHeader("x=y"), null);
  assert.equal(tokenFromCookieHeader(null), null);
  assert.match(clearSessionCookie(), /Max-Age=0/);
});

// ---- handlers

const limiterOf = (limit = 10) => createRateLimiter(limit, 60_000, () => NOW.getTime());

test("handlers redirect to the home page with a cookie on success and back with an error code on refusal", async () => {
  const f = fakeStore();
  const h = { ...deps(f.store), limiter: limiterOf() };
  const up = await handleSignUp(h, { form: { email: "a@b.co", password: "a long enough phrase" }, ip: "1.2.3.4" });
  assert.equal(up.status, 303);
  assert.equal(up.location, "/");
  assert.match(up.setCookie ?? "", /^ap_session=/);
  const bad = await handleSignIn(h, { form: { email: "a@b.co", password: "wrong wrong wrong" }, ip: "1.2.3.4" });
  assert.deepEqual(bad, { status: 303, location: "/signin?error=credentials" });
  const dup = await handleSignUp(h, { form: { email: "a@b.co", password: "a long enough phrase" }, ip: "1.2.3.4" });
  assert.equal(dup.location, "/signup?error=email_taken");
  assert.equal(dup.setCookie, undefined);
});

test("handlers limit attempts per address", async () => {
  const f = fakeStore();
  const h = { ...deps(f.store), limiter: limiterOf(2) };
  const form = { email: "a@b.co", password: "wrong wrong wrong" };
  await handleSignIn(h, { form, ip: "9.9.9.9" });
  await handleSignIn(h, { form, ip: "9.9.9.9" });
  assert.equal((await handleSignIn(h, { form, ip: "9.9.9.9" })).location, "/signin?error=rate_limited");
  assert.equal((await handleSignIn(h, { form, ip: "8.8.8.8" })).location, "/signin?error=credentials");
});

test("an unexpected failure shows a generic message and logs only the error name", async () => {
  const logged: Record<string, string>[] = [];
  const store = { ...fakeStore().store, findCredentials: async () => { throw new TypeError("connect postgres://u:secret@db failed"); } };
  const h = { ...deps(store), limiter: limiterOf(), log: (_m: string, fields: Record<string, string>) => logged.push(fields) };
  const r = await handleSignIn(h, { form: { email: "a@b.co", password: "whatever whatever" }, ip: "1.1.1.1" });
  assert.equal(r.location, "/signin?error=server");
  assert.deepEqual(logged, [{ error: "TypeError" }]);
  assert.ok(!JSON.stringify([r, logged]).includes("secret"));
});

test("sign-out clears the cookie and removes the session", async () => {
  const f = fakeStore();
  const up = await signUp(deps(f.store), { email: "a@b.co", password: "a long enough phrase" });
  const r = await handleSignOut(deps(f.store), `${SESSION_COOKIE}=${up.session.token}`);
  assert.equal(r.location, "/signin");
  assert.match(r.setCookie ?? "", /Max-Age=0/);
  assert.equal(f.sessions.size, 0);
});

test("only known error codes become page text, and a cross-site post is detected", () => {
  assert.equal(messageForCode("credentials"), SIGNIN_REFUSAL);
  assert.equal(messageForCode("<script>alert(1)</script>"), null);
  assert.equal(messageForCode("constructor"), null);
  assert.equal(messageForCode(undefined), null);
  assert.ok(Object.values(PAGE_MESSAGES).every((m) => m.length > 0));
  assert.equal(isSameOrigin(null, "app.test"), true);
  assert.equal(isSameOrigin("https://app.test", "app.test"), true);
  assert.equal(isSameOrigin("https://evil.test", "app.test"), false);
  assert.equal(isSameOrigin("junk", "app.test"), false);
});

// ---- no magic link (AC-R1.1b)

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(`${dir}/${n}`).isDirectory() ? listFiles(`${dir}/${n}`) : [`${dir}/${n}`]));
}

test("no magic-link, one-time-code or email-reset route exists", () => {
  const routes = listFiles("app").filter((f) => /route\.ts$|page\.tsx$/.test(f));
  assert.ok(routes.some((r) => r.endsWith("app/signin/page.tsx")) && routes.some((r) => r.endsWith("app/signup/page.tsx")));
  const authRoutes = routes.filter((r) => r.startsWith("app/api/auth/")).map((r) => r.split("/")[3]).sort();
  assert.deepEqual(authRoutes, ["signin", "signout", "signup"]);
  assert.ok(!routes.some((r) => /magic|otp|passwordless|reset|forgot|verify-email/i.test(r)));
  const store = Object.keys(fakeStore().store).sort();
  assert.deepEqual(store, ["createAccount", "createSession", "deleteSession", "findCredentials", "resolveSession", "updatePasswordHash"]);
});

test("the pages post to the route handlers and take their error text from codes", () => {
  for (const [page, action] of [["signin", "/api/auth/signin"], ["signup", "/api/auth/signup"]]) {
    const src = readFileSync(`app/${page}/page.tsx`, "utf8");
    assert.ok(src.includes(`action="${action}"`) && src.includes('method="post"'));
    assert.ok(src.includes("messageForCode"));
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(src), "no raw hex colour");
  }
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(readFileSync("app/auth.css", "utf8")), "no raw hex colour in the page styles");
});

// ---- Postgres adapter, with a recording client

test("the pg adapter calls only auth_* functions and maps a duplicate email to EmailTaken", async () => {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const reply: Record<string, unknown> = {};
  const client = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      const fn = /FROM (auth_\w+)|SELECT (auth_\w+)/.exec(sql)!;
      const r = reply[fn[1] ?? fn[2]];
      if (r instanceof Error) throw r;
      return { rows: r ?? [] };
    },
  };
  const store = createPgAuthStore(client);
  reply.auth_create_account = [{ user_id: "u", workspace_id: "w", member_id: "m" }];
  assert.deepEqual(await store.createAccount({ email: "a@b.co", passwordHash: "h", workspaceName: "W", signingKeyId: "k1", sessionHash: "s", sessionExpiresAt: NOW }), { userId: "u", workspaceId: "w", memberId: "m" });
  reply.auth_create_account = Object.assign(new Error("duplicate key"), { code: "23505" });
  await assert.rejects(store.createAccount({ email: "a@b.co", passwordHash: "h", workspaceName: "W", signingKeyId: "k1", sessionHash: "s", sessionExpiresAt: NOW }), EmailTaken);
  assert.equal(await store.findCredentials("x@y.zz"), null);
  reply.auth_find_credentials = [{ user_id: "u", workspace_id: "w", password_hash: "h" }];
  assert.deepEqual(await store.findCredentials("a@b.co"), { userId: "u", workspaceId: "w", passwordHash: "h" });
  reply.auth_resolve_session = [{ user_id: "u", workspace_id: "w", member_id: "m", role: "admin" }];
  assert.equal(await store.resolveSession("t", NOW), null, "an unknown role is not a session");
  reply.auth_resolve_session = [{ user_id: "u", workspace_id: "w", member_id: "m", role: "staff" }];
  assert.equal((await store.resolveSession("t", NOW))?.role, "staff");
  await store.createSession("u", "t", NOW);
  await store.updatePasswordHash("u", "h");
  await store.deleteSession("t");
  assert.ok(calls.every((c) => /auth_\w+\(/.test(c.sql) && !/\b(users|sessions|members|workspaces)\b/.test(c.sql)));
  assert.ok(calls.every((c) => !c.sql.includes("a@b.co")), "values are bound, never interpolated");
});

// ---- migration 0011 structure

const sql = readFileSync("db/migrations/0011_auth.sql", "utf8").replace(/--[^\n]*/g, "");

test("0011 gives ap_app no table access and only EXECUTE on definer functions owned by ap_definer", () => {
  assert.ok(!/GRANT[^;]*\bTO[^;]*\bap_app\b[^;]*;/i.test(sql.replace(/GRANT EXECUTE ON FUNCTION[^;]*;/g, "")), "no non-EXECUTE grant to ap_app");
  const fns = [...sql.matchAll(/CREATE FUNCTION (auth_\w+)/g)].map((m) => m[1]);
  assert.equal(fns.length, 6);
  for (const fn of fns) {
    assert.match(sql, new RegExp(`ALTER FUNCTION ${fn}\\([^)]*\\) OWNER TO ap_definer`));
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION ${fn}\\([^)]*\\) FROM PUBLIC`));
    assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION ${fn}\\([^)]*\\) TO ap_app`));
  }
  assert.equal((sql.match(/SECURITY DEFINER SET search_path = pg_catalog, public/g) ?? []).length, 6);
  assert.match(sql, /email text NOT NULL UNIQUE CHECK \(email = lower\(email\)/);
  assert.match(sql, /token_hash text PRIMARY KEY/);
  const resolveBody = sql.slice(sql.indexOf("CREATE FUNCTION auth_resolve_session"), sql.indexOf("CREATE FUNCTION auth_delete_session"));
  assert.ok(!resolveBody.includes("password_hash"), "resolve returns no hash");
});
