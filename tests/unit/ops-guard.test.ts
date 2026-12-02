// CR1-R53.2, CR1-R53.7 (CR-01 task 56.2): the operator session guard behind requireOperator() and operatorForRoute(). It
// reads only the ap_ops token, refuses a missing, unknown or disabled session, closes an idle (30 minutes) or expired
// (8 hours, or past expires_at) one with the session-ended notice, and moves last_seen_at on a session in use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { operatorGate, type OperatorGateDeps } from "../../src/ops/guard.ts";
import { hashOpsToken, OPS_HARD_LIMIT_MS, OPS_IDLE_MS } from "../../src/ops/session-rules.ts";
import { parseCidrList } from "../../src/ops/cidr.ts";
import type { OpsSessionRecord } from "../../src/ops/auth-store.ts";

const T = Date.UTC(2026, 11, 1, 9, 0, 0);
const TOKEN = "Q".repeat(43);
const COOKIE = `ap_ops=${TOKEN}`;

function fixture(record: Partial<OpsSessionRecord> | null, nowMs = T + 60_000) {
  const calls: string[] = [];
  const looked: string[] = [];
  const base: OpsSessionRecord = {
    sessionId: "0190a000-0000-7000-8000-0000000000aa",
    operatorId: "0190a000-0000-7000-8000-000000000001",
    email: "ops@example.com",
    disabled: false,
    createdAt: new Date(T),
    lastSeenAt: new Date(T),
    expiresAt: new Date(T + OPS_HARD_LIMIT_MS),
  };
  const deps: OperatorGateDeps = {
    enabled: true,
    cidrs: [],
    now: () => new Date(nowMs),
    store: {
      async resolveSession(h) {
        looked.push(h);
        return record === null ? null : { ...base, ...record };
      },
      async touchSession(id, now) {
        calls.push(`touch ${id} ${now.getTime()}`);
      },
      async closeSession(id, now) {
        calls.push(`close ${id} ${now.getTime()}`);
      },
    },
  };
  return { deps, calls, looked };
}

test("a session in use passes, by its token hash, and last_seen_at moves to now", async () => {
  const f = fixture({});
  const r = await operatorGate(f.deps, { cookieHeader: `ap_session=${"W".repeat(43)}; ${COOKIE}`, ip: "203.0.113.9" });
  assert.deepEqual(r, { ok: true, operator: { operatorId: "0190a000-0000-7000-8000-000000000001", email: "ops@example.com", sessionId: "0190a000-0000-7000-8000-0000000000aa" } });
  assert.deepEqual(f.looked, [hashOpsToken(TOKEN)]);
  assert.deepEqual(f.calls, [`touch 0190a000-0000-7000-8000-0000000000aa ${T + 60_000}`]);
});

test("a workspace session alone is no operator session: sign in to the console (CR1-R53.7)", async () => {
  const f = fixture({});
  const r = await operatorGate(f.deps, { cookieHeader: `ap_session=${"W".repeat(43)}`, ip: null });
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.response.status === 303 && r.response.location === "/ops/signin");
  assert.deepEqual(f.looked, [], "no lookup without an ap_ops token");
  const bad = await operatorGate(f.deps, { cookieHeader: "ap_ops=short", ip: null });
  assert.ok(!bad.ok && bad.response.status === 303 && bad.response.location === "/ops/signin");
});

test("an unknown, revoked or disabled operator's session is sent to sign-in and the cookies are cleared", async () => {
  for (const record of [null, { disabled: true }]) {
    const f = fixture(record);
    const r = await operatorGate(f.deps, { cookieHeader: COOKIE, ip: null });
    assert.ok(!r.ok && r.response.status === 303, JSON.stringify(record));
    assert.equal(r.response.location, "/ops/signin");
    assert.equal(r.response.setCookies.length, 2);
    assert.deepEqual(f.calls, []);
  }
});

test("idle for 30 minutes: closed, with the session-ended notice", async () => {
  const justBefore = fixture({}, T + OPS_IDLE_MS - 1);
  assert.equal((await operatorGate(justBefore.deps, { cookieHeader: COOKIE, ip: null })).ok, true);
  const f = fixture({}, T + OPS_IDLE_MS);
  const r = await operatorGate(f.deps, { cookieHeader: COOKIE, ip: null });
  assert.ok(!r.ok && r.response.status === 303);
  assert.equal(r.response.location, "/ops/signin?notice=session_ended");
  for (const c of r.response.setCookies) assert.match(c, /Max-Age=0/);
  assert.deepEqual(f.calls, [`close 0190a000-0000-7000-8000-0000000000aa ${T + OPS_IDLE_MS}`]);
});

test("8 hours after sign-in, or past expires_at, the session is closed however active it is", async () => {
  const hard = fixture({ lastSeenAt: new Date(T + OPS_HARD_LIMIT_MS - 60_000) }, T + OPS_HARD_LIMIT_MS);
  const r = await operatorGate(hard.deps, { cookieHeader: COOKIE, ip: null });
  assert.ok(!r.ok && r.response.status === 303 && r.response.location === "/ops/signin?notice=session_ended");
  const early = fixture({ expiresAt: new Date(T + 30_000) }, T + 60_000);
  const e = await operatorGate(early.deps, { cookieHeader: COOKIE, ip: null });
  assert.ok(!e.ok && e.response.status === 303 && e.response.location === "/ops/signin?notice=session_ended");
  assert.match(early.calls[0] ?? "", /^close /);
});

test("the console off is 404 and an address off the list is the refusal, before any lookup", async () => {
  const off = fixture({});
  assert.deepEqual(await operatorGate({ ...off.deps, enabled: false }, { cookieHeader: COOKIE, ip: null }), { ok: false, response: { status: 404 } });
  const cidrs = parseCidrList("10.0.0.0/8");
  assert.ok(cidrs);
  const r = await operatorGate({ ...off.deps, cidrs }, { cookieHeader: COOKIE, ip: "198.51.100.7" });
  assert.ok(!r.ok && r.response.status === 403);
  assert.deepEqual(off.looked, []);
  assert.equal((await operatorGate({ ...off.deps, cidrs }, { cookieHeader: COOKIE, ip: "10.9.8.7" })).ok, true);
});

test("the ops pages and routes use the guard and the ops pool, never the workspace session or workspace pools", () => {
  const page = readFileSync("app/ops/page.tsx", "utf8");
  assert.match(page, /await requireOperator\(\)/);
  for (const f of ["app/ops/page.tsx", "app/ops/layout.tsx", "app/ops/signin/page.tsx", "app/api/ops/signin/route.ts", "app/api/ops/signout/route.ts", "src/ops/ops-server.ts", "src/ops/ops-db.ts"]) {
    // Code only: the header comments name the workspace modules to say they are not used.
    const src = readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, /requireSession|sessionOrRedirect|workspaceClient|workspaceTx|web-data\.ts|auth-server\.ts/, f);
  }
  for (const f of ["app/api/ops/signin/route.ts", "app/api/ops/signout/route.ts"]) assert.match(readFileSync(f, "utf8"), /if \(opsCrossSite\(req\)\) return/, f);
  assert.match(readFileSync("src/ops/ops-db.ts", "utf8"), /urlKey: "OPS_DATABASE_URL"/);
});
