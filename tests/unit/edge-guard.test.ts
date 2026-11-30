// Logic behind middleware.ts (AC-R30.1, AC-R30.3 to AC-R30.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIp, createEdgeGuard, publicRouteToken } from "../../src/platform/security/edge-guard.ts";

test("every response carries the security headers, hashed inline scripts included", () => {
  const g = createEdgeGuard({ now: () => 0, scriptHashes: ["abc="] });
  const d = g({ path: "/people", forwardedFor: "1.2.3.4" });
  assert.equal(d.allowed, true);
  assert.match(d.headers["Content-Security-Policy"], /'sha256-abc='/);
  assert.ok(d.headers["Strict-Transport-Security"]);
  assert.equal(d.headers["X-Content-Type-Options"], "nosniff");
  assert.ok(d.headers["Referrer-Policy"]);
  assert.match(d.headers["Permissions-Policy"], /camera=\(\)/);
});

test("camera and microphone are allowed only under /capture", () => {
  const g = createEdgeGuard({ now: () => 0 });
  assert.match(g({ path: "/capture/e1" }).headers["Permissions-Policy"], /camera=\(self\)/);
});

test("non-public routes are never rate limited", () => {
  const g = createEdgeGuard({ now: () => 0, ipLimit: 1 });
  for (let i = 0; i < 10; i++) assert.equal(g({ path: "/people", forwardedFor: "1.2.3.4" }).allowed, true);
});

test("a public route over the per-IP limit is refused with 429, Retry-After and the headers; the window then resets", () => {
  let t = 0;
  const g = createEdgeGuard({ now: () => t, ipLimit: 2, receiptLimit: 100, windowMs: 10_000 });
  for (const p of ["/r/a", "/w/b"]) assert.equal(g({ path: p, forwardedFor: "1.2.3.4" }).allowed, true);
  const d = g({ path: "/v/c", forwardedFor: "1.2.3.4" });
  assert.equal(d.allowed, false);
  assert.equal(d.status, 429);
  assert.equal(d.headers["Retry-After"], "10");
  assert.ok(d.headers["Content-Security-Policy"]);
  assert.equal(g({ path: "/r/a", forwardedFor: "5.6.7.8" }).allowed, true);
  t = 10_000;
  assert.equal(g({ path: "/r/a", forwardedFor: "1.2.3.4" }).allowed, true);
});

test("the per-receipt limit applies across different IPs", () => {
  const g = createEdgeGuard({ now: () => 0, ipLimit: 100, receiptLimit: 2 });
  assert.equal(g({ path: "/r/tok", forwardedFor: "1.1.1.1" }).allowed, true);
  assert.equal(g({ path: "/r/tok", forwardedFor: "2.2.2.2" }).allowed, true);
  assert.equal(g({ path: "/r/tok", forwardedFor: "3.3.3.3" }).status, 429);
  assert.equal(g({ path: "/r/other", forwardedFor: "3.3.3.3" }).allowed, true);
});

test("clientIp takes the last forwarded entry, then the remote address, then unknown", () => {
  assert.equal(clientIp({ forwardedFor: "9.9.9.9, 1.2.3.4" }), "1.2.3.4");
  assert.equal(clientIp({ forwardedFor: "", remoteIp: "7.7.7.7" }), "7.7.7.7");
  assert.equal(clientIp({}), "unknown");
});

test("publicRouteToken reads the second segment and ignores other paths", () => {
  assert.equal(publicRouteToken("/r/abc/more"), "abc");
  assert.equal(publicRouteToken("/w/"), "");
  assert.equal(publicRouteToken("/api/health"), null);
  assert.equal(publicRouteToken("/rx/abc"), null);
});
