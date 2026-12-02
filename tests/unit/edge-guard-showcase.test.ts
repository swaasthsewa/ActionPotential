// The public showcase routes in the edge guard (CR-01 task 37.1; CR1-R25.1, Addendum 15.7): `/` and `/lab` need no session,
// and the page decides by session. Look-alike paths and every member page still send a signed-out visitor to sign in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEdgeGuard, needsSession, publicRouteToken } from "../../src/platform/security/edge-guard.ts";

test("/ is open without a session cookie and is not rate limited as a token route", () => {
  assert.equal(needsSession("/"), false);
  assert.equal(publicRouteToken("/"), null);
  const g = createEdgeGuard({ now: () => 0 });
  const d = g({ path: "/", forwardedFor: "1.2.3.4" });
  assert.deepEqual([d.allowed, d.status, d.location], [true, 200, undefined]);
  assert.ok(d.headers["Content-Security-Policy"], "the security headers are still set");
  // With a malformed cookie the page is still served: the page shows the showcase to anyone without a valid session.
  assert.equal(g({ path: "/", cookie: "ap_session=short" }).allowed, true);
  for (let i = 0; i < 100; i++) assert.equal(g({ path: "/", forwardedFor: "1.2.3.4" }).allowed, true, "no per-IP limit on the page");
});

test("/lab and its subpaths are open; only exact / is open, so member pages still redirect to sign-in", () => {
  for (const p of ["/lab", "/lab/"]) assert.equal(needsSession(p), false, p);
  for (const p of ["/labx", "/people", "/pipeline", "/revival", "/consent", "/admin", "/api/demo/open", "//", "/index"]) assert.equal(needsSession(p), true, p);
  const g = createEdgeGuard({ now: () => 0 });
  const d = g({ path: "/pipeline", forwardedFor: "1.2.3.4" });
  assert.deepEqual([d.allowed, d.status, d.location], [false, 303, "/signin"]);
});
