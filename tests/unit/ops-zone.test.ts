// CR1-R53.4, CR1-R53.7 (CR-01 task 56.2): zone separation in middleware.ts. In /ops and /api/ops the workspace session
// cookie is removed and an ap_ops cookie is needed (except on sign-in and sign-out); elsewhere ap_ops is removed. The console
// off answers 404, an address off OPS_ALLOWED_CIDRS the plain refusal. The zone's own headers (noindex, no-store, CSP with
// frame-ancestors 'none'), the root layout without workspace chrome there, and the tab list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEdgeGuard, needsSession } from "../../src/platform/security/edge-guard.ts";
import { securityHeaders } from "../../src/platform/security/headers.ts";
import { parseCidrList } from "../../src/ops/cidr.ts";
import { OPS_OPEN_PATHS, OPS_ZONE_HEADERS, withoutCookie, zoneDecision, type ZoneRequest } from "../../src/ops/zone.ts";
import { currentOpsTab, OPS_TABS, opsTabHref } from "../../src/ops/tabs.ts";

const WS = `ap_session=${"W".repeat(43)}`;
const OPS = `ap_ops=${"O".repeat(43)}`;
const base: ZoneRequest = { path: "/ops", cookie: null, ip: "203.0.113.9", enabled: true, cidrs: [] };
const at = (over: Partial<ZoneRequest>) => zoneDecision({ ...base, ...over });

test("outside the zone ap_ops is removed from the request, whatever the path", () => {
  for (const path of ["/", "/people", "/api/auth/signin", "/opsx", "/api/opsy", "/c/e/tok"]) {
    assert.deepEqual(at({ path, cookie: `${WS}; ${OPS}; theme=dark` }), { zone: "workspace", cookie: `${WS}; theme=dark` }, path);
  }
  assert.deepEqual(at({ path: "/people", cookie: OPS }), { zone: "workspace", cookie: null });
  assert.deepEqual(at({ path: "/people", cookie: null, enabled: false }), { zone: "workspace", cookie: null });
});

test("in the zone the workspace session is removed, and a page without ap_ops goes to the operator sign-in", () => {
  for (const path of ["/ops", "/ops/health", "/api/ops/purge"]) {
    assert.deepEqual(at({ path, cookie: WS }), { zone: "ops", action: "sign_in" }, `${path}: a workspace session is not enough`);
    assert.deepEqual(at({ path, cookie: `${WS}; ${OPS}` }), { zone: "ops", action: "pass", cookie: OPS }, path);
  }
  for (const path of OPS_OPEN_PATHS) assert.deepEqual(at({ path, cookie: WS }), { zone: "ops", action: "pass", cookie: null }, path);
  assert.deepEqual(at({ path: "/ops", cookie: "ap_ops=" }), { zone: "ops", action: "sign_in" }, "an empty cookie is no cookie");
});

test("the console off answers 404 on every zone path, before the address and the cookie", () => {
  for (const path of ["/ops", "/ops/signin", "/ops/health", "/api/ops", "/api/ops/signin"]) {
    assert.deepEqual(at({ path, cookie: OPS, enabled: false, ip: null }), { zone: "ops", action: "not_found" }, path);
  }
});

test("with OPS_ALLOWED_CIDRS set, every zone path refuses another address, the sign-in page too", () => {
  const cidrs = parseCidrList("10.0.0.0/8, 2001:db8::/32");
  assert.ok(cidrs);
  for (const path of ["/ops/signin", "/api/ops/signin", "/ops"]) {
    assert.deepEqual(at({ path, cidrs, ip: "198.51.100.7", cookie: OPS }), { zone: "ops", action: "refuse_address" }, path);
    assert.deepEqual(at({ path, cidrs, ip: null }), { zone: "ops", action: "refuse_address" }, `${path} without an address`);
  }
  assert.deepEqual(at({ path: "/ops/signin", cidrs, ip: "10.4.5.6" }), { zone: "ops", action: "pass", cookie: null });
  assert.deepEqual(at({ path: "/people", cidrs, ip: "198.51.100.7" }), { zone: "workspace", cookie: null }, "the list does not apply outside the zone");
});

test("withoutCookie removes one cookie by exact name and keeps the rest", () => {
  assert.equal(withoutCookie("a=1; ap_ops=x;ap_opsy=2 ;b=3", "ap_ops"), "a=1; ap_opsy=2; b=3");
  assert.equal(withoutCookie("ap_ops=x", "ap_ops"), null);
  assert.equal(withoutCookie(null, "ap_ops"), null);
  assert.equal(withoutCookie(" ; ", "ap_ops"), null);
});

test("the edge guard leaves the zone to its own session check; the workspace zone still needs ap_session", () => {
  for (const p of ["/ops", "/ops/signin", "/ops/health", "/api/ops/signin"]) assert.equal(needsSession(p), false, p);
  for (const p of ["/opsx", "/people", "/api/opsy"]) assert.equal(needsSession(p), true, p);
  const g = createEdgeGuard({ now: () => 0 });
  // An operator with only an ap_ops cookie (it is never sent outside the zone; here it is, to be sure) gets the workspace sign-in.
  const d = g({ path: "/people", cookie: OPS, forwardedFor: "10.0.0.1" });
  assert.equal(d.status, 303);
  assert.equal(d.location, "/signin");
});

test("the zone headers: noindex, no-store, and the CSP with frame-ancestors 'none'", () => {
  assert.deepEqual(OPS_ZONE_HEADERS, { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" });
  const csp = securityHeaders({ path: "/ops/signin" })["Content-Security-Policy"];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /form-action 'self'(;|$)/);
  assert.match(csp, /style-src 'self'(;|$)/);
});

test("middleware applies the zone decision, the zone headers, and drops a client's own zone header", () => {
  const mw = readFileSync("middleware.ts", "utf8");
  assert.match(mw, /zoneDecision\(/);
  assert.match(mw, /forward\.delete\(OPS_ZONE_HEADER\)/);
  assert.match(mw, /forward\.set\(OPS_ZONE_HEADER, "ops"\)/);
  assert.match(mw, /OPS_ZONE_HEADERS/);
  assert.match(mw, /forward\.set\("cookie", zone\.cookie\)/);
  // Edge runtime: the zone modules import no node: module.
  for (const f of ["src/ops/zone.ts", "src/ops/ops-cookie.ts", "src/ops/cidr.ts", "src/platform/config/index.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /from "node:/, f);
});

test("the root layout leaves out the workspace chrome in the zone, and the ops layout sets noindex", () => {
  const root = readFileSync("app/layout.tsx", "utf8");
  const zoneBranch = /if \(h\.get\(OPS_ZONE_HEADER\) === "ops"\) \{([\s\S]*?)\n  \}/.exec(root)?.[1] ?? "";
  assert.ok(zoneBranch, "the zone branch exists");
  for (const chrome of ["TopBar", "LegalStrip", "JudgeTour", "CommandPalette", "Toaster", "shellInput"]) assert.doesNotMatch(zoneBranch, new RegExp(chrome), chrome);
  assert.ok(root.indexOf("OPS_ZONE_HEADER) === \"ops\"") < root.indexOf("await shellInput("), "the workspace session is not read first");
  const ops = readFileSync("app/ops/layout.tsx", "utf8");
  assert.match(ops, /robots: \{ index: false, follow: false \}/);
  assert.match(ops, /import "\.\/ops\.css"/);
  assert.doesNotMatch(ops, /style=\{/);
});

test("the tab list: twelve tabs at /ops/<slug>, in the order of CR1-R54 and Addendum 16.3 (phase M adds five)", () => {
  assert.deepEqual(OPS_TABS.map((t) => t.label), [
    "Health",
    "Jobs",
    "AI spend",
    "Demo copies",
    "Flags",
    "Workspaces",
    "Plans and pricing",
    "Limits",
    "Unit costs",
    "Service charges",
    "Plan requests",
    "Operator audit",
  ]);
  assert.equal(new Set(OPS_TABS.map((t) => t.slug)).size, OPS_TABS.length);
  for (const t of OPS_TABS) assert.match(opsTabHref(t), /^\/ops\/[a-z][a-z-]*$/);
  assert.equal(currentOpsTab("/ops/jobs")?.label, "Jobs");
  assert.equal(currentOpsTab("/ops/ai-spend/2026-12")?.label, "AI spend");
  assert.equal(currentOpsTab("/ops"), null);
  assert.equal(currentOpsTab("/ops/jobsx"), null);
  assert.equal(currentOpsTab(null), null);
});
