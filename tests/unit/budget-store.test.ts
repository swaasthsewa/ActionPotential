import { test } from "node:test";
import assert from "node:assert/strict";
import { createSqlBudgetStore } from "../../src/platform/ai-gateway/budget-store.ts";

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
  assert.equal(await store.reserve(ctx, 60, 100), false);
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
