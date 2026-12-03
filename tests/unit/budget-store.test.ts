// The AI budget store without a database (AC-R28.5; CR1-R56.3, CR1-P11; CR2-R16.3, W1-J3): reserve() is one conditional
// upsert, and a refusal is a BudgetRefusal naming the limit (daily, plan_day, plan_month) and when its count resets, from the
// Clock: the next 00:00 UTC for the day limits, 00:00 UTC on the first of the next month for the month limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSqlBudgetStore, dayLimitThatRefused } from "../../src/platform/ai-gateway/budget-store.ts";
import { budgetRefusalWords, isBudgetRefusal, type ReserveAnswer } from "../../src/platform/ai-gateway/budget-contracts.ts";
import type { PlanLimits } from "../../src/platform/limits/index.ts";

const ctx = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

// Emulates the conditional upsert: the row exists with `tokens` and the cap decides.
function fakeDb() {
  const state = { tokens: 0, log: [] as { sql: string; params: unknown[] }[] };
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      state.log.push({ sql, params });
      if (sql.startsWith("INSERT INTO ai_usage") && sql.includes("RETURNING")) {
        const [, n, cap] = params as [string, number, number];
        if (state.tokens + n > cap) return { rows: [] };
        state.tokens += n;
        return { rows: [{ tokens: state.tokens }] };
      }
      if (sql.startsWith("INSERT INTO ai_usage")) state.tokens = Math.max(0, state.tokens + (params[1] as number));
      return { rows: [] };
    },
  };
  return { client, state };
}

test("reserve is one conditional upsert inside the workspace and refuses over the cap", async () => {
  const { client, state } = fakeDb();
  const store = createSqlBudgetStore(client);
  assert.equal(await store.reserve(ctx, 60, 100), true);
  assert.equal(isBudgetRefusal(await store.reserve(ctx, 60, 100)), true);
  assert.equal(state.tokens, 60);
  const sql = state.log.find((l) => l.sql.includes("RETURNING"))!.sql;
  assert.match(sql, /ON CONFLICT \(workspace_id, day\) DO UPDATE[\s\S]*WHERE ai_usage\.tokens \+ EXCLUDED\.tokens <= \$3/);
  assert.ok(state.log.some((l) => l.sql.includes("set_config")));
});

test("adjust applies a signed delta and never goes below zero", async () => {
  const { client, state } = fakeDb();
  const store = createSqlBudgetStore(client);
  await store.reserve(ctx, 50, 100);
  await store.adjust(ctx, -20);
  assert.equal(state.tokens, 30);
  await store.adjust(ctx, -500);
  assert.equal(state.tokens, 0);
  assert.match(state.log.at(-2)!.sql, /GREATEST\(0,/);
});

test("the uuid parameter is cast so Postgres can infer its type", async () => {
  const { client, state } = fakeDb();
  const store = createSqlBudgetStore(client);
  await store.reserve(ctx, 1, 10);
  await store.adjust(ctx, 1);
  for (const l of state.log.filter((x) => x.sql.startsWith("INSERT INTO ai_usage"))) assert.match(l.sql, /\$1::uuid/);
});

// ─── Typed refusals (CR2-R16.3) ───

const hard = (value: number) => ({ value, mode: "hard" as const });
const soft = (value: number) => ({ value, mode: "soft" as const });

/** A fake Postgres with the plan row, the day row and the month counter, rolled back on ROLLBACK. */
function planDb(limits: PlanLimits | null) {
  const s = { day: 0, month: 0, log: [] as string[] };
  let saved = { day: 0, month: 0 };
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      s.log.push(sql.split(" ")[0] ?? sql);
      if (sql === "BEGIN") saved = { day: s.day, month: s.month };
      if (sql === "ROLLBACK") Object.assign(s, saved);
      if (sql.includes("FROM workspace_plans")) return { rows: limits ? [{ id: "p", plan_id: "p", plan_code: "t", plan_version: 1, plan_name: "T", limits, started_at: new Date("2026-01-01T00:00:00.000Z") }] : [] };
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

/** Mid-afternoon IST on 14 December 2026, and the last minute of a UTC month (still 1 January in India). */
const AT = new Date("2026-12-14T10:00:00.000Z");
const MONTH_END = new Date("2026-12-31T23:59:30.000Z");
const refusalOf = (a: ReserveAnswer) => (a === true ? null : { limit: a.limit, resetsAt: a.resetsAt.toISOString() });

test("CR2-R16.3: past AI_DAILY_TOKEN_BUDGET the refusal names the daily limit and the next 00:00 UTC", async () => {
  const { s, client } = planDb(null);
  const store = createSqlBudgetStore(client, { now: () => AT });
  assert.equal(await store.reserve(ctx, 900, 1000), true);
  const r = await store.reserve(ctx, 200, 1000);
  assert.deepEqual(r, { kind: "budget_refusal", limit: "daily", resetsAt: new Date("2026-12-15T00:00:00.000Z") });
  assert.deepEqual([s.day, s.month], [900, 900], "nothing was added for the refused call");
  // A soft plan day value does not cap the day, so the global budget is still the limit that refused.
  const softDay = planDb({ ai_tokens_day: soft(10) });
  assert.equal(refusalOf(await createSqlBudgetStore(softDay.client, { now: () => AT }).reserve(ctx, 1001, 1000))?.limit, "daily");
});

test("CR2-R16.3: past a hard plan ai_tokens_day lower than the global budget the refusal names plan_day", async () => {
  const { s, client } = planDb({ ai_tokens_day: hard(100) });
  const store = createSqlBudgetStore(client, { now: () => AT });
  assert.equal(await store.reserve(ctx, 80, 1000), true);
  assert.deepEqual(refusalOf(await store.reserve(ctx, 30, 1000)), { limit: "plan_day", resetsAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(s.day, 80);
  // When the global budget is the lower (or equal) cap, the site's daily budget is named: a bigger plan would not help.
  assert.equal(refusalOf(await store.reserve(ctx, 30, 90))?.limit, "daily");
  assert.equal(refusalOf(await store.reserve(ctx, 30, 100))?.limit, "daily");
});

test("CR2-R16.3: past a hard plan ai_tokens_month the refusal names plan_month and the first of next month, and the day is rolled back", async () => {
  const { s, client } = planDb({ ai_tokens_month: hard(100) });
  const store = createSqlBudgetStore(client, { now: () => AT });
  assert.equal(await store.reserve(ctx, 80, 1000), true);
  assert.deepEqual(refusalOf(await store.reserve(ctx, 30, 1000)), { limit: "plan_month", resetsAt: "2027-01-01T00:00:00.000Z" });
  assert.deepEqual([s.day, s.month], [80, 80], "the day's reservation went with the refused month");
  assert.equal(s.log.at(-1), "ROLLBACK");
});

test("CR2-R16.3: the reset time is read from the Clock, including the workspace's clock offset and a month or year end", async () => {
  const seen: number[] = [];
  const clock = (c: { clockOffsetDays: number }) => (seen.push(c.clockOffsetDays), new Date(MONTH_END.getTime() + c.clockOffsetDays * 86_400_000));
  const day = createSqlBudgetStore(planDb(null).client, { now: clock });
  assert.deepEqual(refusalOf(await day.reserve(ctx, 5, 1)), { limit: "daily", resetsAt: "2027-01-01T00:00:00.000Z" }, "the day after 31 December");
  const month = createSqlBudgetStore(planDb({ ai_tokens_month: hard(1) }).client, { now: clock });
  assert.deepEqual(refusalOf(await month.reserve({ ...ctx, clockOffsetDays: 3 }, 5, 1000)), { limit: "plan_month", resetsAt: "2027-02-01T00:00:00.000Z" }, "3 days on is January, so February");
  assert.deepEqual(seen, [0, 3]);
});

test("CR2-R16.3: a reservation within every limit answers exactly true, and each refusal has its own sentence", async () => {
  const { client } = planDb({ ai_tokens_day: hard(500), ai_tokens_month: hard(5000) });
  assert.equal(await createSqlBudgetStore(client, { now: () => AT }).reserve(ctx, 100, 1000), true);
  const words = (["daily", "plan_day", "plan_month"] as const).map((limit) => budgetRefusalWords({ limit }, "15 December"));
  assert.equal(new Set(words).size, 3);
  for (const w of words) assert.match(w, /resets? on 15 December\.$/);
});

test("CR2-R16.3: dayLimitThatRefused names the plan only when its hard day value set a lower cap", () => {
  assert.equal(dayLimitThatRefused(null, 1000), "daily");
  assert.equal(dayLimitThatRefused({}, 1000), "daily");
  assert.equal(dayLimitThatRefused({ ai_tokens_day: soft(10) }, 1000), "daily");
  assert.equal(dayLimitThatRefused({ ai_tokens_day: hard(1000) }, 1000), "daily");
  assert.equal(dayLimitThatRefused({ ai_tokens_day: hard(999) }, 1000), "plan_day");
});
