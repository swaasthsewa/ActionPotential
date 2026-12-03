// Email and password sign-in (task 11.1; AC-R1.1a, AC-R1.1b, AC-R33.7, AC-R35.1). Fake store; no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { DEFAULT_PARAMS, hashPassword, needsRehash, parseHash, verifyPassword } from "../../src/platform/auth/password.ts";
import { SESSION_COOKIE, SESSION_DAYS, clearSessionCookie, hashSessionToken, newSession, sessionCookie, tokenFromCookieHeader, type SessionInfo } from "../../src/platform/auth/session.ts";
import { AuthRefusal, EmailTaken, REFUSAL_MESSAGES, SIGNIN_REFUSAL, asciiLower, currentSession, normaliseEmail, signIn, signOut, signUp, type AuthStore, type NewAccount } from "../../src/platform/auth/signup.ts";
import { NOTICE_MESSAGES, PAGE_MESSAGES, handleSignIn, handleSignOut, handleSignUp, isSameOrigin, messageForCode, noticeForCode, sessionGate } from "../../src/platform/auth/handlers.ts";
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
    async purgeExpiredSessions() {
      let n = 0;
      for (const [k, v] of sessions) if (v.expiresAt <= NOW) { sessions.delete(k); n++; }
      return n;
    },
  };
  return { store, users, workspaces, members, sessions, rehashes };
}
const deps = (store: AuthStore) => ({ store, now: () => NOW, params: CHEAP });
const PW = "a long enough phrase";
/** Sign-up open (SIGNUP_OPEN=true); the closed rule is tested in tests/unit/auth-cr2.test.ts (CR2-R8.2). */
const OPEN = { open: true };
/** Sign-up does not sign in, so tests that need a session sign up and then sign in. */
async function account(f: ReturnType<typeof fakeStore>, email = "a@b.co") {
  await signUp(deps(f.store), { email, password: PW });
  const r = await signIn(deps(f.store), { email, password: PW });
  const user = f.users.find((u) => u.email === email)!;
  return { ...r, memberId: f.members.find((m) => m.userId === user.id)!.id };
}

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

test("sign-up creates the account, a Workspace and an owner Member, and no session (AC-R1.1a)", async () => {
  const f = fakeStore();
  const r = await signUp(deps(f.store), { email: "  Asha@Example.COM ", password: PW, workspaceName: " Asha Trading " });
  assert.equal(r, undefined, "nothing is returned, so a new and a registered email look the same");
  assert.equal(f.users.length, 1);
  assert.equal(f.users[0].email, "asha@example.com");
  assert.deepEqual(f.workspaces.map((w) => w.name), ["Asha Trading"]);
  assert.deepEqual(f.members.map((m) => m.role), ["owner"]);
  assert.equal(f.members[0].userId, f.users[0].id);
  assert.equal(f.members[0].workspaceId, f.workspaces[0].id);
  assert.ok(!f.users[0].hash.includes("a long enough"), "only a hash is stored");
  assert.ok(await verifyPassword(PW, f.users[0].hash));
  assert.equal(f.sessions.size, 0, "sign-up starts no session");
  const s = await signIn(deps(f.store), { email: "asha@example.com", password: PW });
  assert.equal(s.session.expiresAt.getTime() - NOW.getTime(), SESSION_DAYS * 86_400_000);
  assert.ok(f.sessions.has(hashSessionToken(s.session.token)), "the stored key is the hash");
  assert.ok(![...f.sessions.keys()].includes(s.session.token), "the token itself is never stored");
});

test("sign-up for a registered email gives the same result and changes nothing (no account enumeration)", async () => {
  const f = fakeStore();
  const first = await signUp(deps(f.store), { email: "a@b.co", password: PW });
  const again = await signUp(deps(f.store), { email: "A@B.co", password: "another long phrase" });
  assert.deepEqual(again, first);
  assert.equal(f.users.length, 1);
  assert.ok(await verifyPassword(PW, f.users[0].hash), "the stored password is untouched");
  const h = { ...deps(f.store), limiter: limiterOf() };
  const a = await handleSignUp(h, { form: { email: "new@b.co", password: PW }, ip: "1.1.1.1" }, OPEN);
  const b = await handleSignUp(h, { form: { email: "a@b.co", password: PW }, ip: "1.1.1.1" }, OPEN);
  assert.deepEqual(a, b);
  assert.equal(a.location, "/signin?notice=account_ready");
  assert.equal(a.setCookie, undefined);
  assert.ok(noticeForCode("account_ready"));
  assert.equal(noticeForCode("<b>x</b>"), null);
  assert.equal(noticeForCode("constructor"), null);
  assert.ok(Object.values(NOTICE_MESSAGES).every((m) => !/already|exists|taken/i.test(m)));
});

test("sign-up uses a default workspace name and refuses bad input with a reason", async () => {
  const f = fakeStore();
  await signUp(deps(f.store), { email: "a@b.co", password: "0123456789" });
  assert.equal(f.workspaces[0].name, "My workspace");
  const cases: [{ email: unknown; password: unknown; workspaceName?: unknown }, string][] = [
    [{ email: "nope", password: "0123456789" }, "email"],
    [{ email: "a@b.co", password: "short" }, "password_short"],
    [{ email: "a@b.co", password: "x".repeat(129) }, "password_long"],
    [{ email: "c@b.co", password: "0123456789", workspaceName: "w".repeat(81) }, "workspace_name"],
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
  await signUp(deps(f.store), { email: "a@b.co", password: PW });
  const r = await signIn(deps(f.store), { email: "A@b.co", password: PW });
  assert.equal(r.workspaceId, f.users[0].workspaceId);
  const s = await currentSession(deps(f.store), r.session.token);
  assert.deepEqual(s, { userId: f.users[0].id, workspaceId: f.users[0].workspaceId, memberId: f.members[0].id, role: "owner" });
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
  assert.equal(f.sessions.size, 0, "no refused sign-in made a session");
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
  const up = await account(f);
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
  const up = await account(f);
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

test("sign-in redirects home with a cookie, sign-up redirects to sign-in, and a refusal redirects back with an error code", async () => {
  const f = fakeStore();
  const h = { ...deps(f.store), limiter: limiterOf() };
  const up = await handleSignUp(h, { form: { email: "a@b.co", password: PW }, ip: "1.2.3.4" }, OPEN);
  assert.deepEqual(up, { status: 303, location: "/signin?notice=account_ready" });
  const ok = await handleSignIn(h, { form: { email: "a@b.co", password: PW }, ip: "1.2.3.4" });
  assert.equal(ok.location, "/");
  assert.match(ok.setCookie ?? "", /^ap_session=/);
  const bad = await handleSignIn(h, { form: { email: "a@b.co", password: "wrong wrong wrong" }, ip: "1.2.3.4" });
  assert.deepEqual(bad, { status: 303, location: "/signin?error=credentials" });
  const short = await handleSignUp(h, { form: { email: "c@b.co", password: "short" }, ip: "1.2.3.4" }, OPEN);
  assert.equal(short.location, "/signup?error=password_short");
});

test("sign-in is throttled per email, so rotating addresses does not help; other emails are unaffected", async () => {
  const f = fakeStore();
  const h = { ...deps(f.store), limiter: limiterOf(1000), emailLimiter: limiterOf(3) };
  await signUp(h, { email: "a@b.co", password: PW });
  const form = { email: "a@b.co", password: "wrong wrong wrong" };
  for (let i = 0; i < 3; i++) assert.equal((await handleSignIn(h, { form, ip: `10.0.0.${i}` })).location, "/signin?error=credentials");
  assert.equal((await handleSignIn(h, { form, ip: "10.0.0.99" })).location, "/signin?error=rate_limited");
  assert.equal((await handleSignIn(h, { form: { ...form, email: "A@B.CO" }, ip: "10.0.0.100" })).location, "/signin?error=rate_limited", "case does not make a new key");
  assert.equal((await handleSignIn(h, { form: { ...form, email: "other@b.co" }, ip: "10.0.0.99" })).location, "/signin?error=credentials");
});

test("a request with no client address is refused, not put in a shared bucket", async () => {
  const f = fakeStore();
  const logged: string[] = [];
  const h = { ...deps(f.store), limiter: limiterOf(1), log: (m: string) => logged.push(m) };
  for (let i = 0; i < 3; i++) assert.equal((await handleSignIn(h, { form: { email: "a@b.co", password: PW }, ip: null })).location, "/signin?error=no_address");
  assert.equal((await handleSignUp(h, { form: { email: "a@b.co", password: PW }, ip: "  " }, OPEN)).location, "/signup?error=no_address");
  assert.equal(logged.length, 4);
  assert.equal((await handleSignIn(h, { form: { email: "a@b.co", password: "wrong wrong wrong" }, ip: "1.1.1.1" })).location, "/signin?error=credentials", "a real address is not locked out by the others");
  assert.ok(messageForCode("no_address"));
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
  const up = await account(f);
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

// ---- email normalisation

test("emails are lowercased for A to Z only and must be printable ASCII, matching the Postgres CHECK in every locale", async () => {
  assert.equal(asciiLower("ÀSHA@Example.COM"), "Àsha@example.com", "non-ASCII letters are left as they are");
  assert.equal(normaliseEmail(" Asha@Example.COM "), "asha@example.com");
  for (const bad of ["Àsha@example.com", "asha@exämple.com", "İ@example.com", "asha@example.cöm", "a@b@c.co", "a b@c.co", "a@b"]) {
    assert.throws(() => normaliseEmail(bad), (e: unknown) => e instanceof AuthRefusal && e.code === "email", bad);
  }
  // Every accepted address survives the database check email = lower(email): it has no uppercase ASCII and no non-ASCII.
  const email = normaliseEmail("MiXeD.Case+tag@Sub.Example.ORG");
  assert.ok(email === email.toLowerCase() && /^[\x21-\x7e]+$/.test(email));
  const f = fakeStore();
  await assert.rejects(signUp(deps(f.store), { email: "Àsha@example.com", password: PW }), (e: unknown) => e instanceof AuthRefusal && e.code === "email");
  assert.equal(f.users.length, 0);
});

// ---- session gate and purge

test("sessionGate returns the session for a good cookie and a sign-in redirect for anything else", async () => {
  const f = fakeStore();
  const up = await account(f);
  const good = await sessionGate(deps(f.store), `x=y; ${SESSION_COOKIE}=${up.session.token}`);
  assert.deepEqual(good, { ok: true, session: { userId: f.users[0].id, workspaceId: f.users[0].workspaceId, memberId: f.members[0].id, role: "owner" } });
  const forged = newSession(NOW).token;
  for (const header of [null, "", "x=y", `${SESSION_COOKIE}=short`, `${SESSION_COOKIE}=${forged}`]) {
    assert.deepEqual(await sessionGate(deps(f.store), header), { ok: false, redirect: "/signin" }, String(header));
  }
  await signOut(deps(f.store), up.session.token);
  assert.equal((await sessionGate(deps(f.store), `${SESSION_COOKIE}=${up.session.token}`)).ok, false);
  const later = { ...deps(f.store), now: () => new Date(NOW.getTime() + (SESSION_DAYS + 1) * 86_400_000) };
  const again = await signIn(deps(f.store), { email: "a@b.co", password: PW });
  assert.equal((await sessionGate(later, `${SESSION_COOKIE}=${again.session.token}`)).ok, false, "an expired session is refused");
});

test("the store can purge expired sessions", async () => {
  const f = fakeStore();
  await account(f);
  f.sessions.set("old", { userId: "u1", expiresAt: new Date(NOW.getTime() - 1) });
  assert.equal(await f.store.purgeExpiredSessions(), 1);
  assert.equal(f.sessions.size, 1);
});

// ---- no magic link (AC-R1.1b)

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(`${dir}/${n}`).isDirectory() ? listFiles(`${dir}/${n}`) : [`${dir}/${n}`]));
}

test("no magic-link or one-time-code route exists; the password reset is the only mailer path (CR2-R18, D1)", () => {
  const routes = listFiles("app").filter((f) => /route\.ts$|page\.tsx$/.test(f));
  assert.ok(routes.some((r) => r.endsWith("app/signin/page.tsx")) && routes.some((r) => r.endsWith("app/signup/page.tsx")));
  const authRoutes = [...new Set(routes.filter((r) => r.startsWith("app/api/auth/")).map((r) => r.split("/")[3]))].sort();
  // "demo" is the Demo_Persona sign-in (task 25.2): one click, no email, no password, only when DEMO_ENABLED is on.
  // "reset" is the password reset (CR-02 W2-A6): the only place a mail can start.
  assert.deepEqual(authRoutes, ["demo", "reset", "signin", "signout", "signup"]);
  assert.ok(!routes.some((r) => /magic|otp|passwordless|verify-email|forgot/i.test(r)));
  // Every reset route, and nothing else named for a reset: asking for a mailed link, using a link, and the owner's issued link.
  assert.deepEqual(routes.filter((r) => /reset/i.test(r)).sort(), [
    "app/api/auth/reset/issue/route.ts",
    "app/api/auth/reset/request/route.ts",
    "app/api/auth/reset/use/route.ts",
    "app/reset/[token]/page.tsx",
    "app/reset/request/page.tsx",
  ]);
  // Of those, only the request route can lead to a mail: it is the one wired to the account mail sender.
  const mailers = routes.filter((r) => /resetRequestDeps|sendAccountMail|account-mail/.test(readFileSync(r, "utf8")));
  assert.deepEqual(mailers, ["app/api/auth/reset/request/route.ts"]);
  const reset = readFileSync("src/platform/auth/reset.ts", "utf8");
  assert.equal((reset.match(/deps\.mail\.send\(/g) ?? []).length, 1, "one send, the reset link");
  assert.match(reset, /deps\.mail\.send\(passwordResetMail\(hit\.to, link\)\)/, "to the address the account row gives");
  const store = Object.keys(fakeStore().store).sort();
  assert.deepEqual(store, ["createAccount", "createSession", "deleteSession", "findCredentials", "purgeExpiredSessions", "resolveSession", "updatePasswordHash"]);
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
      const fn = /FROM (auth_\w+)|SELECT (auth_\w+|purge_expired_sessions)/.exec(sql)!;
      const r = reply[fn[1] ?? fn[2]];
      if (r instanceof Error) throw r;
      return { rows: r ?? [] };
    },
  };
  const store = createPgAuthStore(client);
  reply.auth_create_account = [{ user_id: "u", workspace_id: "w", member_id: "m" }];
  const acct = { email: "a@b.co", passwordHash: "h", workspaceName: "W", signingKeyId: "k1" };
  assert.deepEqual(await store.createAccount(acct), { userId: "u", workspaceId: "w", memberId: "m" });
  assert.equal(calls[0].params?.length, 4, "no session arguments");
  reply.auth_create_account = Object.assign(new Error("duplicate key"), { code: "23505" });
  await assert.rejects(store.createAccount(acct), EmailTaken);
  reply.auth_create_account = Object.assign(new Error("check violation"), { code: "23514" });
  await assert.rejects(store.createAccount(acct), (e: unknown) => e instanceof AuthRefusal && e.code === "email", "a failed email CHECK is an email refusal, not a server error");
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
  reply.purge_expired_sessions = [{ purged: "3" }];
  assert.equal(await store.purgeExpiredSessions(), 3);
  assert.ok(calls.every((c) => /(auth_\w+|purge_expired_sessions)\(/.test(c.sql) && !/\b(users|sessions|members|workspaces)\b/.test(c.sql)));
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

// ---- migration 0012: the Web process's own login role

const sql12 = readFileSync("db/migrations/0012_auth_login_role.sql", "utf8").replace(/--[^\n]*/g, "");

test("0012 revokes the credential and session functions from ap_app and grants them only to ap_web_login", () => {
  assert.match(sql12, /CREATE ROLE ap_web_login NOLOGIN NOBYPASSRLS/);
  for (const sig of ["auth_find_credentials(text)", "auth_create_session(uuid, text, timestamptz)", "auth_update_password_hash(uuid, text)"]) {
    const esc = sig.replace(/[()]/g, "\\$&");
    assert.match(sql12, new RegExp(`REVOKE EXECUTE ON FUNCTION ${esc} FROM ap_app;`), sig);
    assert.match(sql12, new RegExp(`GRANT EXECUTE ON FUNCTION ${esc} TO ap_web_login;`), sig);
    assert.doesNotMatch(sql12, new RegExp(`GRANT EXECUTE ON FUNCTION ${esc}[^;]*ap_app`), sig);
  }
  // The new account function is never granted to ap_app, and nothing here grants ap_web_login a table.
  assert.doesNotMatch(sql12, /GRANT EXECUTE ON FUNCTION auth_create_account[^;]*ap_app/);
  assert.ok(!/GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)\b/i.test(sql12), "no table grant");
  assert.doesNotMatch(sql12.replace(/NOBYPASSRLS/g, ""), /BYPASSRLS/, "the login role does not bypass RLS");
  // After 0012 the only grants of those three functions in 0011 + 0012 net to ap_web_login: simulate the grant ledger.
  const acl = new Map<string, Set<string>>();
  for (const text of [readFileSync("db/migrations/0011_auth.sql", "utf8"), readFileSync("db/migrations/0012_auth_login_role.sql", "utf8")]) {
    for (const m of text.replace(/--[^\n]*/g, "").matchAll(/(GRANT|REVOKE) EXECUTE ON FUNCTION (\w+\([^)]*\)) (?:TO|FROM) ([\w, ]+);/g)) {
      const set = acl.get(m[2]) ?? new Set<string>();
      for (const role of m[3].split(",").map((r) => r.trim())) m[1] === "GRANT" ? set.add(role) : set.delete(role);
      acl.set(m[2], set);
    }
  }
  for (const sig of ["auth_find_credentials(text)", "auth_create_session(uuid, text, timestamptz)", "auth_update_password_hash(uuid, text)"]) {
    assert.deepEqual([...(acl.get(sig) ?? [])], ["ap_web_login"], sig);
  }
});

test("0012 replaces create_account without session arguments, caps sessions per user and adds a purge function", () => {
  assert.match(sql12, /DROP FUNCTION auth_create_account\(text, text, text, text, text, timestamptz\)/);
  assert.match(sql12, /CREATE FUNCTION auth_create_account\(p_email text, p_password_hash text, p_workspace_name text, p_signing_key_id text\)/);
  assert.match(sql12, /ALTER FUNCTION auth_create_account\(text, text, text, text\) OWNER TO ap_definer/);
  assert.match(sql12, /REVOKE ALL ON FUNCTION auth_create_account\(text, text, text, text\) FROM PUBLIC/);
  assert.match(sql12, /CREATE OR REPLACE FUNCTION auth_create_session[\s\S]*?OFFSET 9[\s\S]*?INSERT INTO public\.sessions/);
  assert.match(sql12, /CREATE FUNCTION purge_expired_sessions\(\)[\s\S]*?DELETE FROM public\.sessions[\s\S]*?expires_at <= now\(\)/);
  assert.match(sql12, /ALTER FUNCTION purge_expired_sessions\(\) OWNER TO ap_definer/);
  assert.match(sql12, /REVOKE ALL ON FUNCTION purge_expired_sessions\(\) FROM PUBLIC/);
  assert.equal((sql12.match(/SECURITY DEFINER SET search_path = pg_catalog, public/g) ?? []).length, 3);
  assert.match(sql12, /^[\s\S]*SET ROLE ap_migrator;[\s\S]*RESET ROLE;\s*$/);
});

test("the Web auth pool uses AUTH_DATABASE_URL, never DATABASE_URL", () => {
  const src = readFileSync("src/auth-server.ts", "utf8");
  assert.match(src, /urlKey: "AUTH_DATABASE_URL"/);
  assert.doesNotMatch(src, /"DATABASE_URL"/);
  const pg = readFileSync("src/pg-client.ts", "utf8");
  assert.match(pg, /is not set/);
});
