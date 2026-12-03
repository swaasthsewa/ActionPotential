// The public trust routes in the edge guard (CR-01 task 31.2; CR1-R39.5, CR1-R40.2, AC-R30.1): `/trust`, `/verify` and
// `/api/trust/verify` need no session; the verifier is limited per IP in its own bucket.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEdgeGuard, needsSession, OPEN_LIMITED_ROUTES, publicRouteToken } from "../../src/platform/security/edge-guard.ts";
import { TRUST_VERIFY_PER_MINUTE } from "../../src/views/trust.ts";

test("/trust and /api/trust/verify are open without a session; /verify (signed in since D2) and look-alike paths are not", () => {
  for (const p of ["/trust", "/api/trust/verify"]) assert.equal(needsSession(p), false, p);
  for (const p of ["/verify", "/trusted", "/trust-me", "/verifyx", "/api/trust", "/api/trust/verify-all", "/api/consent/verify"]) assert.equal(needsSession(p), true, p);
  const g = createEdgeGuard({ now: () => 0 });
  for (const p of ["/trust", "/api/trust/verify"]) {
    const d = g({ path: p, forwardedFor: "1.2.3.4" });
    assert.deepEqual([d.allowed, d.status], [true, 200], p);
    assert.ok(d.headers["Content-Security-Policy"], p);
  }
  assert.equal(g({ path: "/trusted", forwardedFor: "1.2.3.4" }).status, 303, "still sent to sign in");
  assert.equal(publicRouteToken("/api/trust/verify"), null, "not a token route");
});

test("the public verifier allows 20 requests a minute per IP, then 429 with Retry-After; other IPs and pages are not counted", () => {
  assert.equal(OPEN_LIMITED_ROUTES["/api/trust/verify"], TRUST_VERIFY_PER_MINUTE);
  assert.equal(TRUST_VERIFY_PER_MINUTE, 20);
  let t = 0;
  const g = createEdgeGuard({ now: () => t, windowMs: 60_000 });
  for (let i = 0; i < 20; i++) assert.equal(g({ path: "/api/trust/verify", forwardedFor: "9.9.9.9" }).allowed, true, `request ${i + 1}`);
  const over = g({ path: "/api/trust/verify", forwardedFor: "9.9.9.9" });
  assert.deepEqual([over.allowed, over.status, over.headers["Retry-After"]], [false, 429, "60"]);
  assert.equal(g({ path: "/api/trust/verify", forwardedFor: "8.8.8.8" }).allowed, true, "another address has its own bucket");
  for (let i = 0; i < 30; i++) assert.equal(g({ path: "/trust", forwardedFor: "9.9.9.9" }).allowed, true, "the page itself is not limited");
  // The receipt routes keep their own buckets.
  assert.equal(g({ path: "/c/r/some-receipt-token-1234", forwardedFor: "9.9.9.9" }).allowed, true);
  t = 60_000;
  assert.equal(g({ path: "/api/trust/verify", forwardedFor: "9.9.9.9" }).allowed, true, "the window resets");
});

test("the verifier is refused without a client address (no shared bucket), and an IPv6 /64 shares one bucket", () => {
  const g = createEdgeGuard({ now: () => 0, openLimits: { "/api/trust/verify": 2 } });
  assert.deepEqual([g({ path: "/api/trust/verify" }).allowed, g({ path: "/api/trust/verify" }).status], [false, 400]);
  assert.equal(g({ path: "/api/trust/verify", forwardedFor: "2001:db8:1:2::1" }).allowed, true);
  assert.equal(g({ path: "/api/trust/verify", forwardedFor: "2001:db8:1:2::2" }).allowed, true);
  assert.equal(g({ path: "/api/trust/verify", forwardedFor: "2001:db8:1:2::3" }).status, 429);
});
