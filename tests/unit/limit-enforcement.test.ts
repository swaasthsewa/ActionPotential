// Plan limit enforcement without a database (CR-01 tasks 63.2 and 63.3; CR1-R56.3 to CR1-R56.6, CR1-R56.8, CR1-R56.9,
// CR1-P10, CR1-P11; Addendum 16.5 and 16.12):
//   * the fixed ?error=limit_<key> codes and the refusal words built from the current values (why, when, what);
//   * the 80% notices for Today and /admin (sun, coral once reached), none on a demo copy or without a plan;
//   * the per-minute limiter (hard, soft, none) and the per-process plan cache behind the API and MCP limiters;
//   * which request paths the API limiter counts: never one of NEVER_LIMITED_ROUTES, and the never-limited files use no limit;
//   * the MCP_Server's per-key limit, the AI budget store's plan cap and month rollback, the key island's limit answer;
//   * DEMO_SIGNIN_PER_MINUTE (default 30) and the /lab MCP run limit of 30 a minute per address.
// The Postgres side is tests/unit/limit-enforcement-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIMIT_KEYS, NEVER_LIMITED_MODULES, NEVER_LIMITED_ROUTES, isNeverLimitedPath, type PlanLimits } from "../../src/platform/limits/index.ts";
import { createMinuteLimiter, createPlanLimitsCache, isApiLimitedPath, MINUTE_MS } from "../../src/platform/limits/minute-limiter.ts";
import { isLimitRefused, LimitRefused } from "../../src/platform/limits/enforce.ts";
import { LIMIT_REFUSED_FALLBACK, NOTICE_KEYS, effectiveLimit, limitErrorCode, limitKeyOfError, limitNotices, limitRefusal } from "../../src/views/limit-notices.ts";
import { createSqlBudgetStore } from "../../src/platform/ai-gateway/budget-store.ts";
import { createMcpServer, type McpScope } from "../../mcp/server.ts";
import { MCP_KEY_PREFIX, type McpKeyStore } from "../../src/modules/mcp-key/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { CREATE_LIMITED, LIMIT_CODE, LIMIT_HREF, createKeyOutcome } from "../../src/views/mcp-key-client.ts";
import { INTEGRATIONS_HREF } from "../../src/views/admin-integrations.ts";
import { ConfigError, parseEnv } from "../../src/platform/config/index.ts";
import { createEdgeGuard, OPEN_LIMITED_ROUTES } from "../../src/platform/security/edge-guard.ts";
import { checkText } from "../../scripts/check-copy.ts";

const hard = (value: number) => ({ value, mode: "hard" as const });
const soft = (value: number) => ({ value, mode: "soft" as const });
const DEC = new Date("2026-12-14T10:00:00.000Z");
const WS = "11111111-1111-4111-8111-111111111111";

test("CR1-R56.5: one fixed ?error= code per limit key, and only those codes name a key", () => {
  for (const key of LIMIT_KEYS) {
    assert.equal(limitErrorCode(key), `limit_${key}`);
    assert.equal(limitKeyOfError(limitErrorCode(key)), key);
  }
  for (const code of [undefined, null, "", "limit_", "limit_nope", "members", "limit_members ", "too_large"]) assert.equal(limitKeyOfError(code), null, String(code));
});

test("CR1-R56.5: the refusal words come from the current values: why, when the count resets and what to do", () => {
  const imports = limitRefusal({ key: "imports_month", limits: { imports_month: hard(5) }, used: 5, now: DEC, globalBudget: 100_000 });
  assert.equal(imports?.text, "This workspace has used its 5 imports for December. The count resets on 1 January. To import more before then, ask for a plan change on Admin.");
  const members = limitRefusal({ key: "members", limits: { members: hard(2) }, used: 2, now: DEC, globalBudget: 100_000 });
  assert.equal(members?.why, "This workspace has 2 members, counting open invites, and its plan allows 2.");
  assert.match(members?.when ?? "", /does not reset by itself/);
  assert.match(members?.what ?? "", /revoke an open invite, or ask for a plan change on Admin/);
  // The page does not know the refused file's size, so the reason names the plan's size only.
  const size = limitRefusal({ key: "import_max_mb", limits: { import_max_mb: hard(20) }, used: 0, now: DEC, globalBudget: 100_000 });
  assert.equal(size?.why, "That file is larger than the 20 MB the plan takes in one import.");
  assert.equal(size?.text, `${size?.why} ${size?.when} ${size?.what}`);
  const api = limitRefusal({ key: "api_calls_minute", limits: { api_calls_minute: hard(120) }, used: 0, now: DEC, globalBudget: 100_000, owner: false });
  assert.match(api?.text ?? "", /^This workspace has made 120 requests in the last minute, the most its plan allows\. The count resets within a minute\. .*ask the workspace owner to request a plan change\.$/);
  // A count that fell since the refusal still reads as the limit reached.
  assert.match(limitRefusal({ key: "imports_month", limits: { imports_month: hard(5) }, used: 2, now: DEC, globalBudget: 100_000 })?.why ?? "", /has used its 5 imports/);
  // A plan that no longer limits the key: no numbers to give, so the page says so in fixed words.
  assert.equal(limitRefusal({ key: "members", limits: null, used: 9, now: DEC, globalBudget: 100_000 }), null);
  assert.equal(limitRefusal({ key: "members", limits: { events_active: hard(1) }, used: 9, now: DEC, globalBudget: 100_000 }), null);
  for (const key of LIMIT_KEYS) {
    const r = limitRefusal({ key, limits: { [key]: hard(3) }, used: 3, now: DEC, globalBudget: 100_000 });
    assert.ok(r, key);
    assert.deepEqual(checkText(`limit-refusal:${key}`, r.text), [], key);
  }
  assert.deepEqual(checkText("limit-refusal:fallback", LIMIT_REFUSED_FALLBACK), []);
});

test("CR1-R56.4: a sun notice from 80% with the numbers and the reset, coral once reached, none below 80%", () => {
  const limits: PlanLimits = { captures_month: soft(50), imports_month: hard(5), members: hard(3), storage_mb: soft(1000), mcp_calls_minute: hard(30), import_max_mb: hard(20) };
  const notices = limitNotices({ limits, levels: { captures_month: 41, imports_month: 5, members: 2, storage_mb: 790 }, now: DEC, demo: false, globalBudget: 100_000 });
  assert.deepEqual(notices.map((n) => [n.key, n.tone]), [["captures_month", "sun"], ["imports_month", "coral"]]);
  assert.equal(notices.find((n) => n.key === "captures_month")?.text, "You have used 41 of 50 captures this month. The count resets on 1 January.");
  assert.equal(
    notices.find((n) => n.key === "imports_month")?.text,
    "You have used 5 of 5 imports this month. The count resets on 1 January. The limit is reached, so new ones are refused. To raise it, ask for a plan change on Admin.",
  );
  const staff = limitNotices({ limits: { captures_month: soft(50) }, levels: { captures_month: 60 }, now: DEC, demo: false, globalBudget: 100_000, owner: false });
  assert.equal(staff[0]?.text, "You have used 60 of 50 captures this month. The count resets on 1 January. Use past the limit still goes ahead and is counted for your statement. To raise it, ask the workspace owner to request a plan change.");
  assert.ok(!NOTICE_KEYS.includes("mcp_calls_minute") && !NOTICE_KEYS.includes("api_calls_minute") && !NOTICE_KEYS.includes("import_max_mb"));
  for (const n of [...notices, ...staff]) assert.deepEqual(checkText(`notice:${n.key}`, n.text), [], n.key);
});

test("CR1-R56.8: never a notice on a demo copy, and none for a workspace with no plan", () => {
  const input = { limits: { captures_month: soft(5000) }, levels: { captures_month: 4900 }, now: DEC, globalBudget: 100_000 };
  assert.equal(limitNotices({ ...input, demo: false }).length, 1);
  assert.deepEqual(limitNotices({ ...input, demo: true }), []);
  assert.deepEqual(limitNotices({ ...input, limits: null, demo: false }), []);
});

test("CR1-R56.3: the AI day limit is the plan value capped by AI_DAILY_TOKEN_BUDGET, in the notice too", () => {
  assert.deepEqual(effectiveLimit({ ai_tokens_day: hard(20_000) }, "ai_tokens_day", 10_000), hard(10_000));
  assert.deepEqual(effectiveLimit({ ai_tokens_day: hard(20_000) }, "ai_tokens_day", 50_000), hard(20_000));
  const [n] = limitNotices({ limits: { ai_tokens_day: hard(20_000) }, levels: { ai_tokens_day: 9_000 }, now: DEC, demo: false, timeZone: "Asia/Kolkata", globalBudget: 10_000 });
  assert.equal(n?.text, "You have used 9,000 of 10,000 AI tokens today. The count resets at 05:30 IST on 15 December.");
});

test("the minute limiter: hard refuses past the value until the window ends, soft goes on and reports the overage, none counts nothing", () => {
  let t = 1_000_000;
  const l = createMinuteLimiter(() => t);
  assert.equal(l.hit("a", hard(2)).outcome, "allow");
  assert.equal(l.hit("a", hard(2)).outcome, "allow");
  const refused = l.hit("a", hard(2));
  assert.deepEqual([refused.outcome, refused.limit, refused.used, refused.retryAfterSeconds], ["refuse", 2, 2, 60]);
  assert.equal(l.hit("b", hard(2)).outcome, "allow", "each key has its own window");
  t += 30_000;
  assert.equal(l.hit("a", hard(2)).retryAfterSeconds, 30);
  t += MINUTE_MS;
  assert.equal(l.hit("a", hard(2)).outcome, "allow", "a new window");
  assert.equal(l.hit("s", soft(1)).outcome, "allow");
  const over = l.hit("s", soft(1));
  assert.deepEqual([over.outcome, over.used, over.overage], ["allow_with_overage", 2, 1]);
  for (let i = 0; i < 5; i++) assert.deepEqual(l.hit("n", null), { outcome: "allow", limit: null, used: 0, overage: 0, retryAfterSeconds: 0 });
  // A hard 0 refuses at once.
  assert.equal(l.hit("z", hard(0)).outcome, "refuse");
});

test("the plan cache reads a workspace at most once a minute, shares a read in flight and does not keep a failure", async () => {
  let t = 0;
  let reads = 0;
  let fail = false;
  const cache = createPlanLimitsCache(async () => {
    reads++;
    if (fail) throw new Error("down");
    return { members: hard(reads) };
  }, () => t);
  const [a, b] = await Promise.all([cache.get(WS), cache.get(WS)]);
  assert.deepEqual([a, b, reads], [{ members: hard(1) }, { members: hard(1) }, 1]);
  t += MINUTE_MS - 1;
  await cache.get(WS);
  assert.equal(reads, 1);
  t += 1;
  fail = true;
  await assert.rejects(cache.get(WS), /down/);
  await new Promise((r) => setImmediate(r));
  fail = false;
  assert.deepEqual(await cache.get(WS), { members: hard(3) }, "the failed read was dropped, so the next request reads again");
});

const samplePath = (p: string): string => p.replace(/\[[^\]]+\]/g, "abc123");

test("CR1-R56.3, CR1-R56.6: the API limiter counts workspace /api routes only, never a never-limited route, sign-in, /ops or a page", () => {
  for (const r of NEVER_LIMITED_ROUTES) {
    const p = samplePath(r.path);
    assert.equal(isNeverLimitedPath(p), true, p);
    assert.equal(isApiLimitedPath(p), false, p);
  }
  assert.equal(isNeverLimitedPath("/api/c/r/abc/export/x"), false, "a segment matches one path segment only");
  for (const p of ["/api/imports", "/api/captures", "/api/admin/invites", "/api/events", "/api/settings/mcp-key", "/api/people/abc/unstitch", "/api/review"]) assert.equal(isApiLimitedPath(p), true, p);
  for (const p of ["/", "/imports/new", "/admin", "/api/auth/demo", "/api/auth/signin", "/api/ops/signin", "/api/health", "/apix"]) assert.equal(isApiLimitedPath(p), false, p);
});

test("CR1-P10: the never-limited routes and modules use no limit, the API limiter included", () => {
  for (const { file } of [...NEVER_LIMITED_ROUTES, ...NEVER_LIMITED_MODULES]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /\b(LimitRefused|isLimitRefused|enforce|countAlways|apiLimit|apiLimitResponse|LimitRefusalNotice)\b|api-limit|limit-notices/, file);
  }
  // The visitor form is counted through its deps (src/web-data.ts), never in the route or the page.
  assert.match(readFileSync("src/web-data.ts", "utf8"), /countVisit: \(ws, ctx\) => countVisitorForm\(/);
  // CR2-R8.4 adds the Referer and Host, so a refused form post goes back to its page.
  assert.match(readFileSync("src/auth-server.ts", "utf8"), /await apiLimit\(h\.get\("x-ap-path"\), gate\.session, \{ referer: h\.get\("referer"\), host: h\.get\("host"\) \}\)/, "requireSession counts the request by the middleware's path");
});

test("LimitRefused is recognised also across a bundle boundary (the same name and a decision with a key)", () => {
  const d = { key: "members" as const, outcome: "refuse" as const, limit: 2, mode: "hard" as const, used: 2, adding: 1, after: 3, overage: 0, resetsAt: null };
  const e = new LimitRefused(d);
  assert.equal(isLimitRefused(e), true);
  assert.equal(e.key, "members");
  assert.equal(isLimitRefused({ name: "LimitRefused", decision: { key: "members" } }), true);
  for (const x of [new Error("x"), null, undefined, { name: "LimitRefused" }, "LimitRefused"]) assert.equal(isLimitRefused(x), false);
});

const KEY = `${MCP_KEY_PREFIX}abcdefghijklmnopqrstuvwxyz012345`;

function mcpServer(limits: PlanLimits | null) {
  const keys: McpKeyStore = { replace: async () => ({ replaced: false }), resolve: async (h) => (h.equals(hashToken(KEY)) ? { workspaceId: WS } : null) };
  let ran = 0;
  const scope = {
    ctx: { workspaceId: WS, clockOffsetDays: 0 },
    limits: async () => limits,
    today: { reviewsWaiting: async () => (ran++, 0), draftsWaiting: async () => 0, people: async () => [], revivalCandidates: async () => 0 },
    // `today` also lists the recent Events (CR2-R39.1).
    events: { recent: async () => [] },
  } as unknown as McpScope;
  const server = createMcpServer({ keys, scope: async (_ws, fn) => fn(scope), callLimit: { limiter: createMinuteLimiter(() => 0), now: () => DEC } });
  return { server, ran: () => ran };
}

test("CR1-R56.3: the MCP_Server's per-key limit comes from the plan's mcp_calls_minute; hard refuses with the reason, soft and no plan go on", async () => {
  const h = mcpServer({ mcp_calls_minute: hard(2) });
  assert.equal((await h.server.call(KEY, "today")).ok, true);
  assert.equal((await h.server.call(KEY, "today")).ok, true);
  const r = await h.server.call(KEY, "today");
  assert.deepEqual(r, {
    ok: false,
    kind: "rate_limited",
    message: "This MCP key has made 2 calls in the last minute, the most the plan allows. The count resets within a minute. Wait a minute and try again. If your client needs more, ask for a plan change on Admin.",
  });
  assert.equal(h.ran(), 2, "the refused call reached no tool");
  for (const limits of [{ mcp_calls_minute: soft(1) }, null]) {
    const s = mcpServer(limits);
    for (let i = 0; i < 4; i++) assert.equal((await s.server.call(KEY, "today")).ok, true);
  }
});

/** A fake Postgres for the budget store: the plan row, the day row and the month counter, with BEGIN, COMMIT and ROLLBACK logged. */
function budgetDb(limits: PlanLimits | null) {
  const s = { day: 0, month: 0, log: [] as string[] };
  let tx = { day: 0, month: 0 };
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      s.log.push(sql.split(" ")[0] ?? sql);
      if (sql === "BEGIN") tx = { day: s.day, month: s.month };
      if (sql === "ROLLBACK") Object.assign(s, tx);
      if (sql.includes("FROM workspace_plans")) return { rows: limits ? [{ id: "p", plan_id: "p", plan_code: "t", plan_version: 1, plan_name: "T", limits, started_at: DEC }] : [] };
      if (sql.startsWith("INSERT INTO ai_usage") && sql.includes("RETURNING")) {
        const [, n, cap] = params as [string, number, number];
        if (s.day + n > cap) return { rows: [] };
        s.day += n;
        return { rows: [{ tokens: s.day }] };
      }
      if (sql.startsWith("INSERT INTO usage_counters")) {
        const n = params[3] as number;
        const limit = params[4] as number | undefined;
        if (sql.includes("WHERE $4::bigint <= $5::bigint") && limit !== undefined && s.month + n > limit) return { rows: [] };
        s.month = Math.max(0, s.month + n);
        return { rows: [{ value: s.month }] };
      }
      if (sql.startsWith("SELECT value, overage FROM usage_counters")) return { rows: [{ value: s.month, overage: 0 }] };
      return { rows: [] };
    },
  };
  return { s, client };
}

const CTX = { workspaceId: WS, clockOffsetDays: 0 };

test("CR1-R56.3: the budget store caps the day at the plan's hard ai_tokens_day under AI_DAILY_TOKEN_BUDGET, and counts the month", async () => {
  const { s, client } = budgetDb({ ai_tokens_day: hard(50) });
  const store = createSqlBudgetStore(client, { now: () => DEC });
  assert.deepEqual(await store.reserve(CTX, 60, 1000), { kind: "budget_refusal", limit: "plan_day", resetsAt: new Date("2026-12-15T00:00:00.000Z") }, "past the plan's 50");
  assert.equal(await store.reserve(CTX, 40, 1000), true);
  assert.deepEqual([s.day, s.month], [40, 40]);
  const none = budgetDb(null);
  assert.equal(await createSqlBudgetStore(none.client).reserve(CTX, 60, 1000), true, "no plan: the global budget alone");
  assert.equal(none.s.month, 60, "and the month is still counted");
});

test("CR1-P11: a hard ai_tokens_month refusal rolls the day's reservation back in the same transaction", async () => {
  const { s, client } = budgetDb({ ai_tokens_month: hard(100) });
  const store = createSqlBudgetStore(client, { now: () => DEC });
  assert.equal(await store.reserve(CTX, 80, 1000), true);
  assert.deepEqual(await store.reserve(CTX, 30, 1000), { kind: "budget_refusal", limit: "plan_month", resetsAt: new Date("2027-01-01T00:00:00.000Z") });
  assert.deepEqual([s.day, s.month], [80, 80]);
  assert.equal(s.log.at(-1), "ROLLBACK");
});

test("CR1-R56.5: the key island opens the tab's refusal for code limit_mcp_keys, and the tab's code is the fixed one", () => {
  assert.equal(LIMIT_CODE, limitErrorCode("mcp_keys"));
  assert.equal(LIMIT_HREF, `${INTEGRATIONS_HREF}&error=${LIMIT_CODE}`);
  assert.deepEqual(createKeyOutcome(403, { ok: false, code: LIMIT_CODE }), { ok: false, message: CREATE_LIMITED, href: LIMIT_HREF });
  assert.equal((createKeyOutcome(403, { ok: false }) as { href?: string }).href, undefined, "the owner-only refusal stays as it was");
});

const BASE = { NODE_ENV: "test", APP_BASE_URL: "http://localhost:3000", DATABASE_URL: "postgres://app@localhost:5432/ap", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32) };

test("CR1-R56.9: DEMO_SIGNIN_PER_MINUTE defaults to 30 and takes a whole number from 1 to 10000", () => {
  assert.equal(parseEnv(BASE).get("DEMO_SIGNIN_PER_MINUTE"), 30);
  assert.equal(parseEnv({ ...BASE, DEMO_SIGNIN_PER_MINUTE: " 45 " }).get("DEMO_SIGNIN_PER_MINUTE"), 45);
  for (const bad of ["0", "-1", "1.5", "abc", "10001"]) {
    assert.throws(() => parseEnv({ ...BASE, DEMO_SIGNIN_PER_MINUTE: bad }), (e: unknown) => e instanceof ConfigError && e.problems.includes("DEMO_SIGNIN_PER_MINUTE must be a whole number from 1 to 10000"), bad);
  }
  for (const f of [".env.example", "infra/parameters.json", "docs/aws-setup.md"]) assert.match(readFileSync(f, "utf8"), /DEMO_SIGNIN_PER_MINUTE/, f);
});

test("CR1-R56.9: the /lab MCP run allows 30 a minute per address, then refuses that address only", () => {
  assert.equal(OPEN_LIMITED_ROUTES["/api/lab/mcp-run"], 30);
  const guard = createEdgeGuard({ now: () => 0 });
  const run = (ip: string) => guard({ path: "/api/lab/mcp-run", forwardedFor: ip, remoteIp: undefined, nonce: "AAAAAAAAAAAAAAAA", cookie: null });
  for (let i = 0; i < 30; i++) assert.equal(run("10.1.2.3").allowed, true, `run ${i + 1}`);
  assert.equal(run("10.1.2.3").allowed, false);
  assert.equal(run("10.1.2.4").allowed, true);
});
