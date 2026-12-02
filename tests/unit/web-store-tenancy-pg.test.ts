// CR1-P1 (CR1-R1.3, AC-P1) against a real Postgres: under concurrency, a Web store built on the transaction-bound client
// (createPgTx, as src/web-data.ts workspaceClient() builds it) returns exactly the caller's rows.
// The defect it guards against (N-01): an autocommitting pool client sends BEGIN, set_config, the query and COMMIT as separate pool
// calls, so on a busy pool a query can run with another request's app.workspace_id and return no rows or the wrong ones.
// SKIPPED unless AP_TEST_DATABASE_URL is set. DATA LEFT BEHIND: workspaces and people (append-only tables block deletes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace } from "../../src/platform/tenancy/index.ts";
import { loadPeople } from "../../src/views/people-store.ts";
import { createPgTodayStore } from "../../src/views/today-store.ts";
import { mulberry32 } from "./consent-fakes.ts";
import { DB_URL, skip } from "./pg-helpers.ts";

const ITERATIONS = 100;
const CONCURRENT = 50;
const WORKSPACES = 6;
const POOL_MAX = 5;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261202) >>> 0;

test(`Web stores on the transaction-bound client never see another workspace (${ITERATIONS} rounds of ${CONCURRENT} concurrent reads, pool ${POOL_MAX}, seed ${seed})`, { skip, timeout: 600_000 }, async () => {
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: { connectionString: string; max: number; options?: string }) => PgPool & { end(): Promise<void> } } };
  const pool = new pg.default.Pool({ connectionString: DB_URL!, max: POOL_MAX, options: "-c role=ap_app" });
  try {
    const { client } = createPgTx(pool);
    const rnd = mulberry32(seed);
    const run = randomUUID().slice(0, 8);
    const expected = new Map<string, string[]>();
    for (let w = 0; w < WORKSPACES; w++) {
      const ws = randomUUID();
      const names = Array.from({ length: 1 + w }, (_, j) => `tenancy-${run}-w${w}-p${j}`);
      await withWorkspace(client, ws, async (tx) => {
        await tx.query("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, $2, 'k1')", [ws, `tenancy-${run}-${w}`]);
        for (const n of names) await tx.query("INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3)", [randomUUID(), ws, n]);
      });
      expected.set(ws, [...names].sort());
    }
    const ids = [...expected.keys()];
    const today = createPgTodayStore(client);

    for (let i = 0; i < ITERATIONS; i++) {
      const reads = Array.from({ length: CONCURRENT }, async () => {
        const ws = ids[Math.floor(rnd() * ids.length)];
        if (rnd() < 0.5) {
          const load = await loadPeople(client, ws);
          const names = load.people.map((p) => p.name).sort();
          assert.deepEqual(names, expected.get(ws), `round ${i}: people of ${ws}`);
        } else {
          const facts = await today.people(ws);
          assert.equal(facts.length, (expected.get(ws) ?? []).length, `round ${i}: Today people of ${ws}`);
          const ctx = await withWorkspace(client, ws, async (tx) => ((await tx.query("SELECT current_setting('app.workspace_id') AS w")) as { rows: { w: string }[] }).rows[0].w);
          assert.equal(ctx, ws, `round ${i}: app.workspace_id inside the scope of ${ws}`);
        }
      });
      await Promise.all(reads);
    }
  } finally {
    await pool.end();
  }
});
