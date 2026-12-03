// The invite accept page and route (CR-01 task 52.2, original task 38): AC-R1.4a (the invited email joins with the invited
// role), AC-R1.5 (an expired, used or revoked link is refused and the page says why), AC-R25.4 (the token is looked up by its
// hash), CR1-R51.2, CR2-R35.1 (busy password hashing answers 503; CR-02 task W3-A7). The definers behind InviteStore are
// tested against Postgres in tests/unit/admin-members-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HASH_BUSY_MESSAGES, HASH_BUSY_RETRY_AFTER_SECONDS, hashPassword, PasswordHashBusy, verifyPassword, type HashLimiter, type ScryptParams } from "../../src/platform/auth/password.ts";
import { hashSessionToken, type SessionInfo } from "../../src/platform/auth/session.ts";
import type { AuthStore } from "../../src/platform/auth/signup.ts";
import { createRateLimiter } from "../../src/platform/security/rate-limit.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import {
  INVITE_ERRORS,
  handleInviteAccept,
  inviteErrorText,
  invitePageView,
  type AcceptStatus,
  type InviteAcceptDeps,
  type InviteLookup,
  type InviteStore,
} from "../../src/views/invite-accept.ts";

const CHEAP: ScryptParams = { N: 1024, r: 8, p: 1 };
// A made-up token of the right shape, assembled so the secret scanner does not read it as a literal.
const TOKEN = ["AbCdEf", "GhIjKl", "MnOpQr", "StUv"].join("");
const NOW = new Date("2026-12-08T10:00:00Z");
const open: InviteLookup = { state: "open", workspaceName: "Sharma Supplies", email: "asha@example.com", role: "staff", expiresAt: "2026-12-14T09:00:00.000Z", demo: false };

function fakes(opts: { lookup?: InviteLookup | null; create?: { status: AcceptStatus; userId: string | null }; accept?: AcceptStatus; credentials?: { email: string; hash: string; userId: string } } = {}) {
  const sessions = new Map<string, string>();
  const calls: { op: string; args: unknown[] }[] = [];
  const store: AuthStore = {
    createAccount: async () => {
      throw new Error("not used by invites");
    },
    findCredentials: async (email) => (opts.credentials && opts.credentials.email === email ? { userId: opts.credentials.userId, workspaceId: "w-home", passwordHash: opts.credentials.hash } : null),
    createSession: async (userId, tokenHash) => void sessions.set(tokenHash, userId),
    updatePasswordHash: async () => undefined,
    resolveSession: async (): Promise<SessionInfo | null> => null,
    deleteSession: async (tokenHash) => void sessions.delete(tokenHash),
    purgeExpiredSessions: async () => 0,
  };
  const invites: InviteStore = {
    lookup: async (h) => (calls.push({ op: "lookup", args: [h] }), opts.lookup === undefined ? open : opts.lookup),
    createAccount: async (h, ph) => (calls.push({ op: "createAccount", args: [h, ph] }), opts.create ?? { status: "joined", userId: "u-new" }),
    accept: async (h, u) => (calls.push({ op: "accept", args: [h, u] }), opts.accept ?? "joined"),
  };
  const deps: InviteAcceptDeps = {
    store,
    invites,
    now: () => NOW,
    params: CHEAP,
    limiter: createRateLimiter(100, 60_000, () => 0),
    emailLimiter: createRateLimiter(100, 60_000, () => 0),
  };
  return { deps, sessions, calls };
}

const cookieToken = (setCookie: string | undefined): string => /^ap_session=([^;]+);/.exec(setCookie ?? "")?.[1] ?? "";

// ─── The page ───

test("an open invite names the workspace, the email, the role and the last day, with both ways to join", () => {
  const v = invitePageView(TOKEN, open, false, {});
  assert.equal(v.state, "open");
  assert.equal(v.title, "Join Sharma Supplies");
  assert.equal(v.message, "Sharma Supplies invited asha@example.com to join as staff. The link works until 14 Dec 2026.");
  assert.equal(v.open?.action, `/api/invite/${TOKEN}`);
  assert.equal(v.open?.email, "asha@example.com");
  assert.equal(v.open?.roleLabel, "Staff");
  assert.equal(v.open?.demoNote, null);
  assert.equal(v.open?.passwordMin, 10);
  assert.equal(invitePageView(TOKEN, { ...open, demo: true }, false, {}).open?.demoNote, "This is a demo copy: invited people join this copy, which is deleted after 24 hours.");
});

test("expired, used, revoked and unknown links are refused and the page says why (AC-R1.5)", () => {
  const expired = invitePageView(TOKEN, { ...open, state: "expired" }, false, {});
  assert.deepEqual([expired.state, expired.title, expired.open], ["expired", "This invite has expired", null]);
  assert.match(expired.message, /work for 7 days/);
  const used = invitePageView(TOKEN, { ...open, state: "used" }, false, {});
  assert.deepEqual([used.state, used.title, used.link], ["used", "This invite was already used", { label: "Sign in", href: "/signin" }]);
  assert.match(used.message, /works once/);
  const revoked = invitePageView(TOKEN, { ...open, state: "revoked" }, false, {});
  assert.deepEqual([revoked.state, revoked.title], ["revoked", "This invite was withdrawn"]);
  for (const v of [invitePageView(TOKEN, null, false, {}), invitePageView("not-a-token", open, false, {}), invitePageView("x".repeat(23), open, false, {})]) {
    assert.deepEqual([v.state, v.title, v.open], ["unknown", "This invite link does not work", null]);
  }
  const broken = invitePageView(TOKEN, "error", false, {});
  assert.equal(broken.state, "error");
  assert.match(broken.message, /Nothing was changed/);
});

test("a signed-in visitor is asked to sign out first, so the invite never joins whoever is signed in", () => {
  const v = invitePageView(TOKEN, open, true, {});
  assert.equal(v.state, "signed_in");
  assert.equal(v.open, null);
  assert.match(v.message, /Sign out, then open this link again to accept the invite for asha@example\.com\./);
  assert.equal(invitePageView(TOKEN, { ...open, state: "used" }, true, {}).state, "used", "a refusal wins over the sign-out prompt");
});

test("?error= shows fixed words only", () => {
  assert.equal(invitePageView(TOKEN, open, false, { error: "email_taken" }).error, INVITE_ERRORS.email_taken);
  for (const bad of [undefined, "", "toString", "Your account is locked"]) assert.equal(inviteErrorText(bad), null, String(bad));
  for (const text of Object.values(INVITE_ERRORS)) assert.ok(!text.includes("!"), text);
});

// ─── The route: sign up and join ───

test("sign-up joins with the invite's token hash, signs the new account in and sends it to Today", async () => {
  const { deps, sessions, calls } = fakes();
  const r = await handleInviteAccept(deps, { token: TOKEN, form: { mode: "signup", password: "a long enough phrase" }, ip: "10.0.0.1" });
  assert.equal(r.status, 303);
  assert.equal(r.location, "/");
  const token = cookieToken(r.setCookie);
  assert.ok(token.length > 20);
  assert.equal(sessions.get(hashSessionToken(token)), "u-new", "the cookie's session belongs to the new account");
  assert.match(r.setCookie ?? "", /HttpOnly; Secure; SameSite=Lax/);
  const create = calls.find((c) => c.op === "createAccount");
  assert.ok(create);
  const [h, passwordHash] = create.args as [Buffer, string];
  assert.deepEqual(h, hashToken(TOKEN));
  assert.ok(await verifyPassword("a long enough phrase", passwordHash), "the password is stored as a scrypt hash");
});

test("sign-up refusals: short or long password, email already registered, and every closed state", async () => {
  const short = fakes();
  assert.equal((await handleInviteAccept(short.deps, { token: TOKEN, form: { mode: "signup", password: "short" }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=password_short`);
  assert.equal((await handleInviteAccept(short.deps, { token: TOKEN, form: { mode: "signup", password: "x".repeat(129) }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=password_long`);
  assert.equal(short.calls.length, 0, "nothing is tried before the password passes");
  for (const status of ["email_taken", "expired", "used", "revoked", "unknown"] as const) {
    const f = fakes({ create: { status, userId: null } });
    const r = await handleInviteAccept(f.deps, { token: TOKEN, form: { mode: "signup", password: "a long enough phrase" }, ip: "10.0.0.1" });
    assert.equal(r.location, `/invite/${TOKEN}?error=${status}`, status);
    assert.equal(r.setCookie, undefined, status);
    assert.equal(f.sessions.size, 0, status);
    assert.ok(inviteErrorText(status), status);
  }
});

// ─── The route: sign in and join ───

test("sign-in with the invited email's password joins and keeps the session", async () => {
  const hash = await hashPassword("existing account phrase", CHEAP);
  const { deps, sessions, calls } = fakes({ credentials: { email: "asha@example.com", hash, userId: "u-old" } });
  const r = await handleInviteAccept(deps, { token: TOKEN, form: { mode: "signin", password: "existing account phrase" }, ip: "10.0.0.1" });
  assert.equal(r.location, "/");
  assert.equal(sessions.get(hashSessionToken(cookieToken(r.setCookie))), "u-old");
  assert.deepEqual(calls.find((c) => c.op === "accept")?.args, [hashToken(TOKEN), "u-old"]);
});

test("sign-in refusals: a wrong password, a closed invite, and an account that may not join (its session is ended)", async () => {
  const hash = await hashPassword("existing account phrase", CHEAP);
  const creds = { email: "asha@example.com", hash, userId: "u-old" };
  const wrong = fakes({ credentials: creds });
  assert.equal((await handleInviteAccept(wrong.deps, { token: TOKEN, form: { mode: "signin", password: "not the phrase at all" }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=credentials`);
  assert.ok(!wrong.calls.some((c) => c.op === "accept"));

  const closed = fakes({ credentials: creds, lookup: { ...open, state: "expired" } });
  assert.equal((await handleInviteAccept(closed.deps, { token: TOKEN, form: { mode: "signin", password: "existing account phrase" }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=expired`);
  assert.equal(closed.sessions.size, 0, "no session is made for a closed invite");
  const missing = fakes({ credentials: creds, lookup: null });
  assert.equal((await handleInviteAccept(missing.deps, { token: TOKEN, form: { mode: "signin", password: "existing account phrase" }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=unknown`);

  for (const status of ["other_workspace", "already_member", "demo_new_account_only", "wrong_account", "used"] as const) {
    const f = fakes({ credentials: creds, accept: status });
    const r = await handleInviteAccept(f.deps, { token: TOKEN, form: { mode: "signin", password: "existing account phrase" }, ip: "10.0.0.1" });
    assert.equal(r.location, `/invite/${TOKEN}?error=${status}`, status);
    assert.equal(r.setCookie, undefined, status);
    assert.equal(f.sessions.size, 0, `${status}: the session signIn made is deleted`);
  }
});

// ─── Guards ───

test("a bad token, no client address, the rate limit, an unknown mode and a store failure all answer fixed codes", async () => {
  const f = fakes();
  assert.equal((await handleInviteAccept(f.deps, { token: "../../etc", form: { mode: "signup", password: "a long enough phrase" }, ip: "10.0.0.1" })).location, "/invite/invalid?error=unknown");
  assert.equal((await handleInviteAccept(f.deps, { token: TOKEN, form: { mode: "signup", password: "a long enough phrase" }, ip: null })).location, `/invite/${TOKEN}?error=no_address`);
  assert.equal((await handleInviteAccept(f.deps, { token: TOKEN, form: { mode: "join" }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=bad_request`);
  assert.equal(f.calls.length, 0);

  const limited = fakes();
  limited.deps.limiter = createRateLimiter(1, 60_000, () => 0);
  await handleInviteAccept(limited.deps, { token: TOKEN, form: { mode: "join" }, ip: "10.0.0.2" });
  assert.equal((await handleInviteAccept(limited.deps, { token: TOKEN, form: { mode: "signup", password: "a long enough phrase" }, ip: "10.0.0.2" })).location, `/invite/${TOKEN}?error=rate_limited`);

  const logged: string[] = [];
  const broken = fakes();
  broken.deps.invites.createAccount = async () => {
    throw new Error("connection to postgres://secret@db failed");
  };
  broken.deps.log = (message, fields) => void logged.push(`${message} ${JSON.stringify(fields)}`);
  assert.equal((await handleInviteAccept(broken.deps, { token: TOKEN, form: { mode: "signup", password: "a long enough phrase" }, ip: "10.0.0.1" })).location, `/invite/${TOKEN}?error=server`);
  assert.ok(logged.length === 1 && !logged[0].includes("secret"), "only the error name is logged");
});

// ─── Busy hashing (CR-02 task W3-A7; CR2-R35.1) ───

test("accepting an invite while password hashing is full answers 503 with the invite words, in both modes, and uses nothing", async () => {
  const full: HashLimiter = { running: 2, waiting: 16, run: () => Promise.reject(new PasswordHashBusy()) };
  const hash = await hashPassword("existing account phrase", CHEAP);
  for (const mode of ["signup", "signin"] as const) {
    const f = fakes({ credentials: { email: open.email, hash, userId: "u-old" } });
    const r = await handleInviteAccept({ ...f.deps, hashLimiter: full }, { token: TOKEN, form: { mode, password: mode === "signup" ? "a long enough phrase" : "existing account phrase" }, ip: "198.51.100.4" });
    assert.equal(r.status, 503, mode);
    assert.equal(r.busy?.text, HASH_BUSY_MESSAGES.invite);
    assert.equal(r.busy?.retryAfterSeconds, HASH_BUSY_RETRY_AFTER_SECONDS);
    assert.equal(r.setCookie, undefined);
    assert.ok(!r.location.includes("error="), "neither server nor credentials");
    assert.deepEqual(f.calls.filter((c) => c.op !== "lookup").map((c) => c.op), [], "no account made and the invite not accepted");
    assert.equal(f.sessions.size, 0);
  }
});
