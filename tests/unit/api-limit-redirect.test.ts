// CR2-R8.4 (W1-A4): a rate-limited form post goes back to the page it came from with ?error=, never to /. CR2-R8.1 (W1-A1):
// a JSON route answers apiLimitResponse, 429 with Retry-After. The pure answers are src/platform/limits/api-refusal.ts;
// src/api-limit.ts builds them from the middleware's x-ap-path and the browser's Referer and Host (requireSession).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { API_LIMIT_ERROR, apiLimitResponse, limitedFormRedirect } from "../../src/platform/limits/api-refusal.ts";

const HOST = "app.test";
const CODE = `error=${API_LIMIT_ERROR}`;

test("CR2-R8.4: a form post goes back to its page (the same-origin Referer), with the fixed code and the page's own query", () => {
  assert.equal(API_LIMIT_ERROR, "limit_api_calls_minute");
  assert.equal(limitedFormRedirect({ path: "/api/people/abc/unstitch", referer: "https://app.test/people/abc", host: HOST }), `/people/abc?${CODE}`);
  assert.equal(limitedFormRedirect({ path: "/api/admin/invites", referer: "https://app.test/admin?tab=members", host: HOST }), `/admin?tab=members&${CODE}`);
  assert.equal(limitedFormRedirect({ path: "/api/review", referer: "http://localhost:3000/review#item-3", host: "localhost:3000" }), `/review?${CODE}`, "the fragment is dropped");
  // A stale one-shot code would say the refused action happened.
  assert.equal(limitedFormRedirect({ path: "/api/admin/members", referer: "https://app.test/admin?tab=workspace&saved=1&error=x&done=y&notice=z", host: HOST }), `/admin?tab=workspace&${CODE}`);
});

test("CR2-R8.4: without a usable Referer, the request's own page; an /api path goes to Today, never back to the route", () => {
  const own = `/?${CODE}`;
  assert.equal(limitedFormRedirect({ path: "/events/new", referer: null, host: HOST }), `/events/new?${CODE}`, "a page path is kept");
  for (const referer of [null, "", "not a url", "https://evil.test/people", "https://app.test.evil.test/people", "javascript:alert(1)", "https://app.test/api/events", "https://app.test/api", "https://app.test//evil.test/x", "https://app.test/\\evil.test"]) {
    assert.equal(limitedFormRedirect({ path: "/api/events", referer, host: HOST }), own, String(referer));
  }
  assert.equal(limitedFormRedirect({ path: "/api/events", referer: "https://app.test/events", host: null }), own, "no Host: the Referer cannot be checked");
  assert.equal(limitedFormRedirect({ path: "/api/events", referer: "https://app.test:8443/events", host: HOST }), own, "another port is another origin");
  for (const path of ["/api/x", "/api/people/abc/note"]) {
    for (const referer of [null, "https://app.test/people", "https://evil.test/"]) {
      const to = limitedFormRedirect({ path, referer, host: HOST });
      assert.ok(to.startsWith("/") && !to.startsWith("//") && !to.startsWith("/\\"), `${path} ${referer} -> ${to}: a path on this site`);
      assert.ok(to.endsWith(CODE), to);
      assert.ok(!to.startsWith("/api"), `${path} ${referer}: never back to an /api route`);
    }
  }
});

test("CR2-R8.4: a post from Today goes back to Today, and a malformed path still stays on this site", () => {
  assert.equal(limitedFormRedirect({ path: "/api/demo/action", referer: "https://app.test/", host: HOST }), `/?${CODE}`);
  assert.equal(limitedFormRedirect({ path: "//evil.test/api/x", referer: null, host: HOST }), `/evil.test/api/x?${CODE}`);
  assert.equal(limitedFormRedirect({ path: "/\\evil.test", referer: null, host: HOST }), `/evil.test?${CODE}`);
});

test("CR2-R8.1: apiLimitResponse is 429 with Retry-After, no-store and the words", async () => {
  const r = apiLimitResponse({ status: 429, text: "The workspace made 120 requests this minute.", retryAfterSeconds: 23, redirect: "/people?error=limit_api_calls_minute" });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("Retry-After"), "23");
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await r.json(), { ok: false, code: API_LIMIT_ERROR, message: "The workspace made 120 requests this minute." });
});

test("CR2-R8.4: requireSession passes the Referer and Host, and apiLimit builds the redirect from them, not from /", () => {
  const limit = readFileSync("src/api-limit.ts", "utf8");
  assert.match(limit, /redirect: limitedFormRedirect\(\{ path, referer: from\.referer, host: from\.host \}\)/);
  assert.doesNotMatch(limit, /redirect: `\/\?error=/, "the old redirect to Today is gone");
  assert.match(readFileSync("src/auth-server.ts", "utf8"), /apiLimit\(h\.get\("x-ap-path"\), gate\.session, \{ referer: h\.get\("referer"\), host: h\.get\("host"\) \}\)/);
  // The middleware names the path for every request it lets through, so x-ap-path is the request's own path.
  assert.match(readFileSync("middleware.ts", "utf8"), /forward\.set\("x-ap-path", path\);/);
});
