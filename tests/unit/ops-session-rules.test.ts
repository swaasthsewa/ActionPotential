// CR1-R53.1, CR1-R53.2, CR1-R53.7 (task 56.2 building blocks): the ap_ops token and hash, the 30-minute idle timeout and
// 8-hour hard limit, the cookie scoped to /ops and /api/ops, the email allow-list and the sign-in rate limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  OPS_COOKIE,
  OPS_HARD_LIMIT_MS,
  OPS_IDLE_MS,
  OPS_SIGNIN_LIMITS,
  checkOpsSignIn,
  clearOpsSessionCookies,
  createOpsSignInLimiters,
  emailAllowed,
  hashOpsToken,
  isOpsPath,
  newOpsSession,
  opsSessionCookies,
  opsTokenFromCookieHeader,
  sessionState,
} from "../../src/ops/session-rules.ts";
import { tokenFromCookieHeader } from "../../src/platform/auth/cookie.ts";

const MIN = 60_000;
const T0 = 1_700_000_000_000;

test("a new session token is 32 random bytes in base64url and only its SHA-256 is kept", () => {
  const a = newOpsSession();
  const b = newOpsSession();
  assert.match(a.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(a.token, "base64url").length, 32);
  assert.notEqual(a.token, b.token);
  assert.equal(a.tokenHash, createHash("sha256").update(a.token, "utf8").digest("hex"));
  assert.equal(hashOpsToken(a.token), a.tokenHash);
  assert.equal(a.tokenHash.includes(a.token), false);
});

test("sessionState: ok, idle after 30 minutes without a request, expired 8 hours after sign-in", () => {
  assert.equal(OPS_IDLE_MS, 30 * MIN);
  assert.equal(OPS_HARD_LIMIT_MS, 8 * 60 * MIN);
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0, nowMs: T0 }), "ok");
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0, nowMs: T0 + 30 * MIN - 1 }), "ok");
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0, nowMs: T0 + 30 * MIN }), "idle");
  // Active all along: still ok just before 8 hours, expired at 8 hours even though it was used a minute ago.
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0 + 8 * 60 * MIN - MIN, nowMs: T0 + 8 * 60 * MIN - 1 }), "ok");
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0 + 8 * 60 * MIN - MIN, nowMs: T0 + 8 * 60 * MIN }), "expired");
  // Both limits passed: the hard limit is reported.
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0, nowMs: T0 + 9 * 60 * MIN }), "expired");
  // Dates work as well as numbers.
  assert.equal(sessionState({ createdAt: new Date(T0), lastSeenAt: new Date(T0 + 10 * MIN), nowMs: T0 + 39 * MIN }), "ok");
  assert.equal(sessionState({ createdAt: new Date(T0), lastSeenAt: new Date(T0 + 10 * MIN), nowMs: T0 + 40 * MIN }), "idle");
});

test("sessionState fails closed on impossible times", () => {
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0 - 1, nowMs: T0 }), "expired");
  assert.equal(sessionState({ createdAt: Number.NaN, lastSeenAt: T0, nowMs: T0 }), "expired");
  assert.equal(sessionState({ createdAt: new Date(Number.NaN), lastSeenAt: T0, nowMs: T0 }), "expired");
  assert.equal(sessionState({ createdAt: T0, lastSeenAt: T0, nowMs: Number.POSITIVE_INFINITY }), "expired");
});

test("the cookie is set twice, at Path=/ops and Path=/api/ops, HttpOnly, Secure, SameSite=Strict, never at Path=/", () => {
  const { token } = newOpsSession();
  const cookies = opsSessionCookies(token);
  assert.deepEqual(cookies, [
    `ap_ops=${token}; Path=/ops; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`,
    `ap_ops=${token}; Path=/api/ops; HttpOnly; Secure; SameSite=Strict; Max-Age=28800`,
  ]);
  for (const c of [...cookies, ...clearOpsSessionCookies()]) assert.doesNotMatch(c, /Path=\/(;|$)/);
  assert.deepEqual(clearOpsSessionCookies(), [
    "ap_ops=; Path=/ops; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "ap_ops=; Path=/api/ops; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ]);
  assert.throws(() => opsSessionCookies("short"), TypeError);
  assert.throws(() => opsSessionCookies(`${token.slice(0, 42)};`), TypeError, "no attribute injection");
});

test("the zone paths and the two cookie readers are separate (CR1-R53.7)", () => {
  for (const p of ["/ops", "/ops/", "/ops/health", "/api/ops", "/api/ops/signin"]) assert.equal(isOpsPath(p), true, p);
  for (const p of ["/", "/opsx", "/api/opsx", "/admin/ops", "/api/auth/signin", "/op"]) assert.equal(isOpsPath(p), false, p);
  const ops = newOpsSession().token;
  const ws = newOpsSession().token;
  const header = `ap_session=${ws}; ${OPS_COOKIE}=${ops}`;
  assert.equal(opsTokenFromCookieHeader(header), ops);
  assert.equal(tokenFromCookieHeader(header), ws);
  assert.equal(opsTokenFromCookieHeader(`ap_session=${ws}`), null, "a workspace cookie is not an operator session");
  assert.equal(tokenFromCookieHeader(`${OPS_COOKIE}=${ops}`), null, "an operator cookie is not a workspace session");
  assert.equal(opsTokenFromCookieHeader(`${OPS_COOKIE}=not-a-token`), null);
  assert.equal(opsTokenFromCookieHeader(null), null);
});

test("emailAllowed ignores case and surrounding spaces; an empty list allows nobody", () => {
  const allowed = ["ops@example.com", " Lead@Example.COM "];
  assert.equal(emailAllowed("ops@example.com", allowed), true);
  assert.equal(emailAllowed("  OPS@EXAMPLE.COM ", allowed), true);
  assert.equal(emailAllowed("lead@example.com", allowed), true);
  assert.equal(emailAllowed("other@example.com", allowed), false);
  assert.equal(emailAllowed("ops@example.com.test", allowed), false);
  assert.equal(emailAllowed("ops@example.com", []), false);
  for (const bad of [undefined, null, 42, "", "ops", ["ops@example.com"]]) assert.equal(emailAllowed(bad, allowed), false, String(bad));
});

test("the sign-in policy limits per address and per email, and is stricter than workspace sign-in", () => {
  assert.ok(OPS_SIGNIN_LIMITS.perAddress.limit <= 10 && OPS_SIGNIN_LIMITS.perAddress.windowMs >= 60_000);
  assert.ok(OPS_SIGNIN_LIMITS.perEmail.limit <= OPS_SIGNIN_LIMITS.perAddress.limit);
});

test("checkOpsSignIn counts per address (IPv6 by /64) and per normalised email", () => {
  let now = T0;
  const policy = { perAddress: { limit: 3, windowMs: 15 * MIN }, perEmail: { limit: 2, windowMs: 15 * MIN } };
  const limiters = createOpsSignInLimiters(() => now, policy);
  // Per email: two tries, then refused from any address, with any spelling of the email.
  assert.equal(checkOpsSignIn(limiters, "203.0.113.1", "ops@example.com").allowed, true);
  assert.equal(checkOpsSignIn(limiters, "203.0.113.2", " OPS@example.com").allowed, true);
  const refused = checkOpsSignIn(limiters, "203.0.113.3", "ops@example.com");
  assert.equal(refused.allowed, false);
  assert.equal(refused.retryAfterSeconds, 15 * 60);
  // Per address: an IPv6 /64 is one address.
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2::2", "2001:db8:1:2::3"]) assert.equal(checkOpsSignIn(limiters, ip, `${ip.slice(-1)}@example.com`).allowed, true, ip);
  assert.equal(checkOpsSignIn(limiters, "2001:db8:1:2::ffff", "fresh@example.com").allowed, false);
  // A value that is not an email counts against the address only.
  assert.equal(checkOpsSignIn(limiters, "198.51.100.1", "not an email").allowed, true);
  // The window ends.
  now += 15 * MIN;
  assert.equal(checkOpsSignIn(limiters, "203.0.113.3", "ops@example.com").allowed, true);
});
