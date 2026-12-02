// The pure limits core, src/platform/limits/index.ts (CR-01 task 63.1; CR1-R56.1, CR1-R56.4 to CR1-R56.8, CR1-P10;
// Addendum 16.5, 16.12): the eleven keys and their classes, the decision per mode, the 80% notice, the reset times, the AI
// daily cap, the refusal text, and the never-limited routes, which must exist and must not use the limits module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  check,
  COUNTED_KEYS,
  dailyTokenCap,
  KEY_CLASS,
  keyClass,
  LIMIT_KEYS,
  limitFor,
  monthOf,
  monthStart,
  NEVER_LIMITED_MODULES,
  NEVER_LIMITED_ROUTES,
  NOTICE_RATIO,
  parsePlanLimits,
  refusalText,
  resetAt,
  showsNotice,
  usageLevel,
  type LimitKey,
} from "../../src/platform/limits/index.ts";
import { PROPOSED_PLANS } from "../../src/views/pricing.ts";
import { checkText } from "../../scripts/check-copy.ts";

const hard = (value: number) => ({ value, mode: "hard" as const });
const soft = (value: number) => ({ value, mode: "soft" as const });

test("CR1-R56.1: the eleven keys, the same list as the plan_limits and usage_counters checks of migrations 0029 and 0036", () => {
  assert.deepEqual([...LIMIT_KEYS], [
    "members", "events_active", "captures_month", "imports_month", "import_max_mb", "ai_tokens_day", "ai_tokens_month", "mcp_keys", "mcp_calls_minute", "api_calls_minute", "storage_mb",
  ]);
  for (const file of ["db/migrations/0029_plans_billing.sql", "db/migrations/0036_workspace_plans_usage.sql"]) {
    const sql = readFileSync(file, "utf8");
    const lists = [...sql.matchAll(/key text NOT NULL CHECK \(key IN \(([\s\S]*?)\)\)/g)].map((m) => [...(m[1] ?? "").matchAll(/'(\w+)'/g)].map((x) => x[1]));
    assert.ok(lists.length >= 1, file);
    for (const l of lists) assert.deepEqual(l, [...LIMIT_KEYS], file);
  }
  assert.deepEqual(Object.keys(KEY_CLASS).sort(), [...LIMIT_KEYS].sort());
  assert.deepEqual([...COUNTED_KEYS], ["captures_month", "imports_month", "ai_tokens_month"]);
  const byClass = (c: string) => LIMIT_KEYS.filter((k) => keyClass(k) === c);
  assert.deepEqual(byClass("standing"), ["members", "events_active", "mcp_keys", "storage_mb"]);
  assert.deepEqual(byClass("day"), ["ai_tokens_day"]);
  assert.deepEqual(byClass("minute"), ["mcp_calls_minute", "api_calls_minute"]);
  assert.deepEqual(byClass("per_action"), ["import_max_mb"]);
});

test("CR1-R56.5: a hard limit allows up to the value and refuses past it, with nothing counted as overage", () => {
  assert.deepEqual(check({ limit: hard(5), used: 3, adding: 2 }), { outcome: "allow", limit: 5, mode: "hard", used: 3, adding: 2, after: 5, overage: 0 });
  assert.deepEqual(check({ limit: hard(5), used: 5, adding: 1 }), { outcome: "refuse", limit: 5, mode: "hard", used: 5, adding: 1, after: 6, overage: 0 });
  assert.equal(check({ limit: hard(5), used: 4, adding: 2 }).outcome, "refuse", "an action that would cross the limit is refused whole");
  assert.equal(check({ limit: hard(0), used: 0, adding: 1 }).outcome, "refuse", "a limit of 0 refuses every action");
  assert.equal(check({ limit: hard(5), used: 9, adding: 0 }).outcome, "allow", "adding nothing is always allowed");
});

test("CR1-R56.5: a soft limit always allows, and reports only the part of this action past the limit as overage", () => {
  assert.deepEqual(check({ limit: soft(10), used: 8, adding: 2 }), { outcome: "allow", limit: 10, mode: "soft", used: 8, adding: 2, after: 10, overage: 0 });
  assert.deepEqual(check({ limit: soft(10), used: 8, adding: 5 }), { outcome: "allow_with_overage", limit: 10, mode: "soft", used: 8, adding: 5, after: 13, overage: 3 });
  assert.equal(check({ limit: soft(10), used: 12, adding: 4 }).overage, 4, "already over: all of this action is overage");
  assert.equal(check({ limit: soft(0), used: 0, adding: 1 }).outcome, "allow_with_overage");
});

test("no plan or an unlisted key: not limited", () => {
  assert.deepEqual(check({ limit: null, used: 1e9, adding: 1e6 }), { outcome: "allow", limit: null, mode: null, used: 1e9, adding: 1e6, after: 1e9 + 1e6, overage: 0 });
  assert.equal(limitFor(null, "members"), null);
  assert.equal(limitFor({ captures_month: soft(1) }, "members"), null);
  assert.deepEqual(limitFor({ members: hard(2) }, "members"), hard(2));
  assert.throws(() => check({ limit: hard(1), used: -1, adding: 1 }), RangeError);
  assert.throws(() => check({ limit: hard(1), used: 0, adding: Number.NaN }), RangeError);
});

test("parsePlanLimits reads the database shape and drops unknown keys and malformed values", () => {
  assert.deepEqual(
    parsePlanLimits({ members: { value: 2, mode: "hard" }, storage_mb: { value: "1000", mode: "soft" }, seats: { value: 1, mode: "hard" }, imports_month: { value: -1, mode: "hard" }, mcp_keys: { value: 1, mode: "firm" } }),
    { members: hard(2), storage_mb: soft(1000) },
  );
  assert.deepEqual(parsePlanLimits(null), {});
  assert.deepEqual(parsePlanLimits([1, 2]), {});
});

test("OD-Z = A and Addendum 16.12: the seeded Starter and Growth modes, and every Demo key soft except ai_tokens_day", () => {
  for (const code of ["starter", "growth"]) {
    const p = PROPOSED_PLANS.find((x) => x.code === code);
    assert.ok(p);
    for (const k of ["ai_tokens_day", "imports_month", "import_max_mb", "members", "mcp_calls_minute"] as const) assert.equal(p.limits[k]?.mode, "hard", `${code} ${k}`);
    for (const k of ["captures_month", "storage_mb"] as const) assert.equal(p.limits[k]?.mode, "soft", `${code} ${k}`);
  }
  const demo = PROPOSED_PLANS.find((x) => x.code === "demo");
  assert.ok(demo);
  for (const k of LIMIT_KEYS) assert.equal(demo.limits[k]?.mode, k === "ai_tokens_day" ? "hard" : "soft", k);
});

test("CR1-R56.4: the notice from 80%, reached at the limit, and never on a demo copy (CR1-R56.8)", () => {
  assert.equal(NOTICE_RATIO, 0.8);
  assert.equal(usageLevel(hard(10), 7), "ok");
  assert.equal(usageLevel(hard(10), 8), "notice");
  assert.equal(usageLevel(soft(10), 10), "reached");
  assert.equal(usageLevel(soft(10), 14), "reached");
  assert.equal(usageLevel(hard(0), 0), "reached");
  assert.equal(usageLevel(null, 1e9), "ok");
  assert.equal(showsNotice("notice", { demo: false }), true);
  assert.equal(showsNotice("reached", { demo: false }), true);
  assert.equal(showsNotice("ok", { demo: false }), false);
  assert.equal(showsNotice("notice", { demo: true }), false);
  assert.equal(showsNotice("reached", { demo: true }), false);
});

test("resetAt: month keys on the first of the next month (UTC), the day key at the next UTC midnight, minute keys in the next minute", () => {
  const now = new Date("2026-12-31T23:59:30.500Z");
  for (const k of ["captures_month", "imports_month", "ai_tokens_month"] as const) assert.equal(resetAt(k, now)?.toISOString(), "2027-01-01T00:00:00.000Z", k);
  assert.equal(resetAt("ai_tokens_day", now)?.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(resetAt("ai_tokens_day", new Date("2026-02-28T05:00:00Z"))?.toISOString(), "2026-03-01T00:00:00.000Z");
  assert.equal(resetAt("captures_month", new Date("2026-01-31T12:00:00Z"))?.toISOString(), "2026-02-01T00:00:00.000Z");
  for (const k of ["mcp_calls_minute", "api_calls_minute"] as const) assert.equal(resetAt(k, now)?.toISOString(), "2027-01-01T00:00:00.000Z", k);
  assert.equal(resetAt("api_calls_minute", new Date("2026-12-05T10:15:00.000Z"))?.toISOString(), "2026-12-05T10:16:00.000Z");
  for (const k of ["members", "events_active", "mcp_keys", "storage_mb", "import_max_mb"] as const) assert.equal(resetAt(k, now), null, k);
  assert.throws(() => resetAt("members", new Date(Number.NaN)), RangeError);
  assert.equal(monthOf(now), "2026-12");
  assert.equal(monthStart(now), "2026-12-01");
});

test("dailyTokenCap: a hard plan value capped by AI_DAILY_TOKEN_BUDGET; a soft value or none leaves the global budget", () => {
  assert.equal(dailyTokenCap({ ai_tokens_day: hard(20_000) }, 100_000), 20_000);
  assert.equal(dailyTokenCap({ ai_tokens_day: hard(500_000) }, 100_000), 100_000);
  assert.equal(dailyTokenCap({ ai_tokens_day: soft(1_000) }, 100_000), 100_000);
  assert.equal(dailyTokenCap(null, 100_000), 100_000);
});

test("CR1-R56.5: the refusal says why, when the count resets and what to do, in plain English", () => {
  const dec = new Date("2026-12-14T09:00:00Z");
  assert.deepEqual(refusalText({ key: "imports_month", limit: 5, used: 5, adding: 1, now: dec }), {
    why: "This workspace has used its 5 imports for December.",
    when: "The count resets on 1 January.",
    what: "To import more before then, ask for a plan change on Admin.",
    text: "This workspace has used its 5 imports for December. The count resets on 1 January. To import more before then, ask for a plan change on Admin.",
  });
  const day = refusalText({ key: "ai_tokens_day", limit: 20_000, used: 19_000, adding: 4_000, now: dec, timeZone: "Asia/Kolkata" });
  assert.equal(day.why, "This would take the workspace past its 20,000 AI tokens for today.");
  assert.equal(day.when, "The count resets at 05:30 IST on 15 December.");
  assert.equal(refusalText({ key: "ai_tokens_day", limit: 1, used: 1, adding: 1, now: dec }).when, "The count resets at 00:00 UTC on 15 December.");
  assert.equal(refusalText({ key: "ai_tokens_month", limit: 300_000, used: 300_000, adding: 10, now: dec }).why, "This workspace has used its 3,00,000 AI tokens for December.");
  const members = refusalText({ key: "members", limit: 2, used: 2, adding: 1, now: dec });
  assert.equal(members.why, "This workspace has 2 members, counting open invites, and its plan allows 2.");
  assert.match(members.when, /does not reset by itself/);
  assert.equal(members.what, "Remove a member or revoke an open invite, or ask for a plan change on Admin.");
  const staff = refusalText({ key: "members", limit: 2, used: 2, adding: 1, now: dec, owner: false });
  assert.equal(staff.what, "To add someone, ask the workspace owner to request a plan change.");
  const file = refusalText({ key: "import_max_mb", limit: 20, used: 0, adding: 34.2, now: dec });
  assert.equal(file.why, "This file is 35 MB, and the plan takes files of up to 20 MB in one import.");
  assert.equal(file.when, "This limit is for each file, so it does not reset.");
  assert.equal(refusalText({ key: "mcp_calls_minute", limit: 30, used: 30, adding: 1, now: dec }).when, "The count resets within a minute.");
  assert.equal(refusalText({ key: "captures_month", limit: 1, used: 1, adding: 1, now: dec }).why, "This workspace has used its 1 capture for December.");
  assert.equal(refusalText({ key: "imports_month", limit: 5, used: 5, adding: 1, now: dec, timeZone: "Not/AZone" }).when, "The count resets on 1 January.", "an unknown zone falls back to UTC");

  // Every key has a text with three sentences, no exclamation mark and no banned word.
  for (const key of LIMIT_KEYS as readonly LimitKey[]) {
    for (const owner of [true, false]) {
      const r = refusalText({ key, limit: 10, used: 10, adding: 1, now: dec, timeZone: "Asia/Kolkata", owner });
      for (const part of [r.why, r.when, r.what]) {
        assert.ok(part.length > 10 && part.endsWith("."), `${key}: ${part}`);
        assert.ok(!part.includes("!"), `${key}: ${part}`);
      }
      assert.equal(r.text, `${r.why} ${r.when} ${r.what}`);
      assert.deepEqual(checkText(`refusal:${key}`, r.text), [], key);
    }
  }
});

test("CR1-P10: every never-limited route and module exists and does not use the limits module", () => {
  const paths = NEVER_LIMITED_ROUTES.map((r) => r.path);
  for (const p of ["/c/r/[receiptToken]", "/api/c/r/[receiptToken]", "/api/c/r/[receiptToken]/export", "/api/c/r/[receiptToken]/erase", "/api/erasure/[id]/complete", "/c/e/[eventToken]", "/api/c/e/[eventToken]", "/api/consent/verify", "/api/consent/export"]) {
    assert.ok(paths.includes(p), p);
  }
  assert.ok(NEVER_LIMITED_MODULES.some((m) => m.what === "the Consent_Gate"));
  for (const { file, path } of [...NEVER_LIMITED_ROUTES, ...NEVER_LIMITED_MODULES.map((m) => ({ ...m, path: m.file }))]) {
    assert.ok(existsSync(file), `${path}: ${file} exists`);
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /platform\/limits/, `${file} must not import the limits module`);
    assert.doesNotMatch(src, /\bcheckAndCount\b|\bplanLimits\b/, `${file} must not check a limit`);
  }
  // A route file sits where its path says.
  for (const r of NEVER_LIMITED_ROUTES) {
    const expected = r.path.startsWith("/api/") ? `app${r.path}/route.ts` : `app${r.path}/page.tsx`;
    assert.equal(r.file, expected, r.path);
  }
});
