// Logic behind middleware.ts (AC-R30.1, AC-R30.3 to AC-R30.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newNonce } from "../../src/platform/security/headers.ts";
import { clientIp, createEdgeGuard, devFallbackIp, needsSession, publicRouteToken } from "../../src/platform/security/edge-guard.ts";

const SESSION = `ap_session=${"a".repeat(43)}`;

test("every response carries the security headers, hashed inline scripts included", () => {
  const g = createEdgeGuard({ now: () => 0, scriptHashes: ["abc="] });
  const d = g({ path: "/people", forwardedFor: "1.2.3.4", cookie: SESSION });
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
  for (let i = 0; i < 10; i++) assert.equal(g({ path: "/people", forwardedFor: "1.2.3.4", cookie: SESSION }).allowed, true);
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

test("clientIp takes the last forwarded entry, then the remote address, then null (no shared bucket)", () => {
  assert.equal(clientIp({ forwardedFor: "9.9.9.9, 1.2.3.4" }), "1.2.3.4");
  assert.equal(clientIp({ forwardedFor: "", remoteIp: "7.7.7.7" }), "7.7.7.7");
  assert.equal(clientIp({}), null);
  assert.equal(clientIp({ forwardedFor: " , ", remoteIp: " " }), null);
});

test("publicRouteToken reads the second segment and ignores other paths", () => {
  assert.equal(publicRouteToken("/r/abc/more"), "abc");
  assert.equal(publicRouteToken("/w/"), "");
  assert.equal(publicRouteToken("/api/health"), null);
  assert.equal(publicRouteToken("/rx/abc"), null);
});

test("a public route with no client address is refused with 400 and does not share a bucket", () => {
  const g = createEdgeGuard({ now: () => 0, ipLimit: 1 });
  for (let i = 0; i < 5; i++) {
    const d = g({ path: "/r/tok" });
    assert.equal(d.allowed, false);
    assert.equal(d.status, 400);
    assert.ok(d.headers["Content-Security-Policy"]);
  }
  assert.equal(g({ path: "/r/tok", forwardedFor: "1.1.1.1" }).allowed, true, "a request with an address is not affected");
  assert.equal(g({ path: "/r/tok", remoteIp: "2.2.2.2" }).allowed, true, "the remote address is the fallback");
});

test("pages need a session cookie; sign-in, sign-up, auth and health routes and public token routes do not", () => {
  // `/` is open since CR1-R25.1 (the page shows Today or the showcase); tests/unit/edge-guard-showcase.test.ts covers it.
  for (const p of ["/people", "/capture/e1", "/api/other", "/signinx"]) assert.equal(needsSession(p), true, p);
  for (const p of ["/signin", "/signup", "/api/auth/signin", "/api/health", "/r/tok", "/v/tok", "/w/tok"]) assert.equal(needsSession(p), false, p);
  const g = createEdgeGuard({ now: () => 0 });
  const d = g({ path: "/people", forwardedFor: "1.1.1.1" });
  assert.equal(d.status, 303);
  assert.equal(d.location, "/signin");
  assert.equal(d.allowed, false);
  assert.ok(d.headers["Content-Security-Policy"]);
  assert.equal(g({ path: "/people", cookie: "ap_session=short" }).status, 303, "a malformed cookie is no session");
  assert.equal(g({ path: "/people", cookie: SESSION }).allowed, true);
  assert.equal(g({ path: "/signin" }).allowed, true);
});

test("the guard puts the request nonce in the Content-Security-Policy", () => {
  const g = createEdgeGuard({ now: () => 0 });
  const n = newNonce();
  assert.match(n, /^[A-Za-z0-9+/]{22}==$/);
  assert.notEqual(n, newNonce());
  const csp = g({ path: "/signin", nonce: n }).headers["Content-Security-Policy"];
  assert.ok(csp.includes(`script-src 'self' 'nonce-${n}'`));
  assert.ok(!/unsafe-inline/.test(csp));
  assert.throws(() => g({ path: "/signin", nonce: "x'; script-src *" }));
});

test("middleware.ts and the layout wire the nonce through x-nonce and the request CSP header", () => {
  const mw = readFileSync("middleware.ts", "utf8");
  assert.match(mw, /newNonce\(\)/);
  assert.match(mw, /forward\.set\("x-nonce", nonce\)/);
  assert.match(mw, /forward\.set\("Content-Security-Policy"/);
  assert.match(mw, /NextResponse\.next\(\{ request: \{ headers: forward \} \}\)/);
  assert.match(mw, /status === 303/);
  assert.doesNotMatch(mw, /INIT_SCRIPT_HASH/);
  const layout = readFileSync("app/layout.tsx", "utf8");
  assert.match(layout, /get\("x-nonce"\)/);
  assert.match(layout, /<script nonce=\{nonce\}/);
  // Edge runtime: the guard and what it imports must not pull in node: modules.
  for (const f of ["src/platform/security/edge-guard.ts", "src/platform/security/headers.ts", "src/platform/security/rate-limit.ts", "src/platform/auth/cookie.ts"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /from "node:/, f);
  }
});

test("only development gets a fallback client address", () => {
  assert.equal(devFallbackIp("development"), "127.0.0.1");
  assert.equal(devFallbackIp("production"), undefined);
  assert.equal(devFallbackIp(undefined), undefined);
  assert.equal(clientIp({ remoteIp: devFallbackIp("production") }), null);
  assert.equal(clientIp({ remoteIp: devFallbackIp("development") }), "127.0.0.1");
});

test("the Visitor_Form, Receipt_Page and their POST routes are public, rate limited and keyed by token (tasks 15.2, 15.3)", () => {
  for (const p of ["/c/e/tok", "/c/r/tok", "/api/c/e/tok", "/api/c/r/tok"]) {
    assert.equal(needsSession(p), false, p);
    assert.equal(publicRouteToken(p), "tok", p);
  }
  assert.equal(publicRouteToken("/c/r/tok/extra"), "tok");
  assert.equal(publicRouteToken("/c/other"), null);
  assert.equal(needsSession("/events"), true);
  const g = createEdgeGuard({ now: () => 0, ipLimit: 100, receiptLimit: 1 });
  assert.equal(g({ path: "/c/r/tok", forwardedFor: "1.1.1.1" }).allowed, true);
  assert.equal(g({ path: "/api/c/r/tok", forwardedFor: "2.2.2.2" }).status, 429, "the page and its POST route share the token's limit");
  assert.equal(g({ path: "/c/r/other", forwardedFor: "3.3.3.3" }).allowed, true, "another token has its own limit");
});

test("the shared booth token has no per-token bucket: many visitors pass, one IP is still limited", () => {
  const g = createEdgeGuard({ now: () => 0, ipLimit: 3, receiptLimit: 1 });
  for (let i = 1; i <= 30; i++) {
    assert.equal(g({ path: i % 2 ? "/c/e/booth" : "/api/c/e/booth", forwardedFor: `9.9.9.${i}` }).allowed, true, `visitor ${i}`);
  }
  for (let i = 0; i < 3; i++) assert.equal(g({ path: "/c/e/booth", forwardedFor: "8.8.8.8" }).allowed, true);
  assert.equal(g({ path: "/c/e/booth", forwardedFor: "8.8.8.8" }).status, 429, "a script from one IP is limited by the IP bucket");
  assert.equal(g({ path: "/c/e/booth", forwardedFor: "7.7.7.7" }).allowed, true, "and other visitors are unaffected");
});

test("the published docs are open without a session; look-alike paths are not (task 10.4, AC-R32.9)", () => {
  for (const p of ["/docs", "/docs/", "/docs/build-log", "/docs/consent"]) assert.equal(needsSession(p), false, p);
  for (const p of ["/docsx", "/documents", "/api/docs"]) assert.equal(needsSession(p), true, p);
  const g = createEdgeGuard({ now: () => 0 });
  const d = g({ path: "/docs/build-log" });
  assert.equal(d.allowed, true);
  assert.equal(d.status, 200);
  assert.ok(d.headers["Content-Security-Policy"]);
  assert.equal(publicRouteToken("/docs/consent"), null, "docs are not a token route, so they are not rate limited by token");
});
