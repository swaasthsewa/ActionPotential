// The public marketing routes in the edge guard (CR-01 tasks 54.2 to 54.4; CR1-R52.1, AC-R30.1): /how-it-works, /features and
// /pricing need no session and are not rate limited as token routes; look-alike paths still need sign-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEdgeGuard, needsSession, OPEN_LIMITED_ROUTES, publicRouteToken } from "../../src/platform/security/edge-guard.ts";

const PAGES = ["/how-it-works", "/features", "/pricing"];

test("/how-it-works, /features and /pricing are open without a session", () => {
  for (const p of PAGES) {
    assert.equal(needsSession(p), false, p);
    assert.equal(publicRouteToken(p), null, `${p} is not a token route`);
    assert.equal(OPEN_LIMITED_ROUTES[p], undefined, `${p} has no extra per-IP bucket`);
  }
  // The billing switch is a query string on the same path.
  const g = createEdgeGuard({ now: () => 0 });
  for (const p of PAGES) {
    const d = g({ path: p, forwardedFor: "1.2.3.4" });
    assert.deepEqual([d.allowed, d.status, d.location], [true, 200, undefined], p);
    assert.ok(d.headers["Content-Security-Policy"], `${p} gets the security headers`);
  }
  assert.deepEqual([g({ path: "/pricing" }).allowed, g({ path: "/pricing" }).status], [true, 200], "no client address is needed for a page");
});

test("look-alike paths and the member pages still send a visitor to sign in", () => {
  for (const p of ["/pricingx", "/pricing-admin", "/featuresx", "/how-it-works-old", "/api/pricing", "/people", "/admin"]) assert.equal(needsSession(p), true, p);
  const g = createEdgeGuard({ now: () => 0 });
  const d = g({ path: "/pricingx", forwardedFor: "1.2.3.4" });
  assert.deepEqual([d.allowed, d.status, d.location], [false, 303, "/signin"]);
});

test("many requests to a marketing page are not counted against any limit", () => {
  const g = createEdgeGuard({ now: () => 0, ipLimit: 2 });
  for (let i = 0; i < 50; i++) assert.equal(g({ path: "/pricing", forwardedFor: "9.9.9.9" }).allowed, true, `request ${i + 1}`);
});
