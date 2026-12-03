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

// CR-02 W3-L3 (CR2-R37.1): the upload pages may PUT straight to the upload bucket; every other page keeps connect-src 'self'.
test("connect-src adds the upload bucket on the upload pages only", async () => {
  const { isUploadPage } = await import("../../src/platform/security/headers.ts");
  const origin = "https://ap-uploads-test.s3.ap-south-1.amazonaws.com";
  const csp = (path: string, uploadOrigins?: string[]) => securityHeaders({ path, uploadOrigins })["Content-Security-Policy"];
  for (const path of ["/imports/new", "/capture", "/capture/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", "/events/e1/cards", "/events/e1/cards/b2"]) {
    assert.ok(isUploadPage(path), path);
    assert.match(csp(path, [origin]), new RegExp(`connect-src 'self' ${origin.replace(/\./g, "\\.")};`), path);
  }
  for (const path of ["/", "/imports", "/imports/new/x", "/imports/123", "/events/e1", "/events/e1/cardsx", "/approvals", "/c/e/token", "/capturex"]) {
    assert.ok(!isUploadPage(path), path);
    assert.match(csp(path, [origin]), /connect-src 'self';/, path);
  }
  // Without S3 the upload pages keep connect-src 'self' too.
  assert.match(csp("/imports/new"), /connect-src 'self';/);
  assert.match(csp("/imports/new", []), /connect-src 'self';/);
});

test("an upload origin that is not https://<host> is refused, so nothing can be injected into the policy", () => {
  for (const bad of ["http://bucket.example.test", "https://bucket.example.test/path", "https://a.example.test; script-src *", "https://*.example.test", "'unsafe-inline'", "https://"]) {
    assert.throws(() => securityHeaders({ path: "/imports/new", uploadOrigins: [bad] }), /upload origin/, bad);
  }
});

test("the edge guard passes the upload origins to the headers of every decision (CR2-R37.1)", async () => {
  const { createEdgeGuard } = await import("../../src/platform/security/edge-guard.ts");
  const origin = "https://ap-uploads-test.s3.ap-south-1.amazonaws.com";
  const g = createEdgeGuard({ now: () => 0, uploadOrigins: [origin] });
  const d = g({ path: "/imports/new", cookie: "ap_session=abc", remoteIp: "127.0.0.1" });
  assert.ok(d.headers["Content-Security-Policy"]!.includes(`connect-src 'self' ${origin};`));
  assert.ok(g({ path: "/people", cookie: "ap_session=abc", remoteIp: "127.0.0.1" }).headers["Content-Security-Policy"]!.includes("connect-src 'self';"));
});
