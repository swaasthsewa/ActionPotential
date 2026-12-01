import { test } from "node:test";
import assert from "node:assert/strict";
import { securityHeaders } from "../../src/platform/security/headers.ts";
import { createRateLimiter, checkPublicRoute } from "../../src/platform/security/rate-limit.ts";

test("CSP has no unsafe-inline and allows only hashed inline scripts", () => {
  const h = securityHeaders({ path: "/", scriptHashes: ["abc123="] });
  const csp = h["Content-Security-Policy"];
  assert.ok(!csp.includes("unsafe-inline"));
  assert.ok(csp.includes("script-src 'self' 'sha256-abc123='"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(csp.includes("object-src 'none'"));
});

test("HSTS, nosniff and referrer policy are set", () => {
  const h = securityHeaders({ path: "/" });
  assert.match(h["Strict-Transport-Security"], /max-age=\d+; includeSubDomains/);
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["Referrer-Policy"], "strict-origin-when-cross-origin");
});

test("camera and microphone are allowed only on /capture/*", () => {
  assert.match(securityHeaders({ path: "/capture/event-1" })["Permissions-Policy"], /camera=\(self\), microphone=\(self\)/);
  for (const p of ["/", "/people", "/captured", "/r/abc"]) {
    assert.match(securityHeaders({ path: p })["Permissions-Policy"], /camera=\(\), microphone=\(\)/);
  }
});

test("a limit is reached, refuses with when to retry, then resets", () => {
  let t = 0;
  const rl = createRateLimiter(2, 60_000, () => t);
  assert.ok(rl.hit("a").allowed);
  assert.ok(rl.hit("a").allowed);
  t = 10_000;
  const r = rl.hit("a");
  assert.equal(r.allowed, false);
  assert.equal(r.retryAfterSeconds, 50);
  assert.ok(rl.hit("b").allowed);
  t = 60_000;
  assert.ok(rl.hit("a").allowed);
});

test("per-IP and per-receipt limits both apply", () => {
  const t = () => 0;
  const ip = createRateLimiter(10, 60_000, t);
  const receipt = createRateLimiter(1, 60_000, t);
  assert.ok(checkPublicRoute(ip, receipt, "1.2.3.4", "r1").allowed);
  const second = checkPublicRoute(ip, receipt, "1.2.3.4", "r1");
  assert.equal(second.allowed, false);
  assert.ok(second.retryAfterSeconds > 0);
  assert.ok(checkPublicRoute(ip, receipt, "1.2.3.4", "r2").allowed);
});

test("form-action is 'self' everywhere, and the Approval desk may also hand over to wa.me and mailto: (AC-R11.3)", () => {
  const csp = (path: string) => securityHeaders({ path })["Content-Security-Policy"];
  assert.ok(csp("/approvals").includes("form-action 'self' https://wa.me https://api.whatsapp.com mailto:;"));
  for (const p of ["/", "/settings", "/review", "/approvals/x", "/c/e/abc"]) assert.ok(csp(p).includes("form-action 'self';"), p);
});
