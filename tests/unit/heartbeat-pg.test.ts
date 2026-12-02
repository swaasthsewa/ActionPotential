// Heartbeats against Postgres (CR-01 task 57.1; CR1-R54.1, CR-O02): the Worker's loop on the Clock writes process_heartbeats
// as ap_app, and the 90-second rule marks a process down. Skips unless AP_TEST_DATABASE_URL is set.
// Each test runs in one transaction that is rolled back, so no heartbeat is left behind; the Clock starts a day after the
// newest committed heartbeat, so rows written elsewhere cannot make a process look up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasCode, openPool, skip, type Conn, type Pool } from "./pg-helpers.ts";
import { readStatuses, runHeartbeat } from "../../src/platform/heartbeat/index.ts";
import { createPgHeartbeatStore } from "../../src/platform/heartbeat/pg-store.ts";

type Q = Conn["query"];

/** One rolled-back transaction as ap_app, with a savepoint helper for statements that must fail. */
async function asAppRolledBack(pool: Pool, fn: (q: Q, fails: (sql: string, params: unknown[], code: string) => Promise<void>) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  const q: Q = c.query.bind(c);
  try {
    await q("BEGIN");
    await q("SET LOCAL ROLE ap_app");
    await fn(q, async (sql, params, code) => {
      await q("SAVEPOINT expect_fail");
      await assert.rejects(q(sql, params), hasCode(code), sql);
      await q("ROLLBACK TO SAVEPOINT expect_fail");
    });
  } finally {
    await q("ROLLBACK").catch(() => undefined);
    c.release();
  }
}

/** A Clock start later than every heartbeat already in the database. */
async function clockBase(q: Q): Promise<number> {
  const at = (await q("SELECT coalesce(max(at), now()) + interval '1 day' AS at FROM process_heartbeats")).rows[0]?.at;
  return new Date(at as string | Date).getTime();
}

test("the Worker's heartbeat loop on the Clock keeps worker and scheduler up, and a process is down 90 seconds after its last beat", { skip }, async () => {
  const pool = await openPool();
  try {
    await asAppRolledBack(pool, async (q) => {
      const store = createPgHeartbeatStore({ query: q });
      const base = await clockBase(q);
      let clock = base;
      const now = () => new Date(clock);
      const controller = new AbortController();
      let sleeps = 0;
      // Beats at base, base + 30 s and base + 60 s, then stops: the Worker process stopped.
      await runHeartbeat({
        store,
        processes: ["worker", "scheduler"],
        instance: "pg-test-worker:1",
        commit: "32bde8a885d9",
        now,
        sleep: async (ms) => {
          clock += ms;
          if (++sleeps === 3) controller.abort();
        },
        signal: controller.signal,
      });
      const rows = (await q("SELECT process, started_at, at, commit FROM process_heartbeats WHERE instance = 'pg-test-worker:1' ORDER BY process")).rows;
      assert.deepEqual(
        rows.map((r) => [r.process, new Date(r.started_at as Date).getTime() - base, new Date(r.at as Date).getTime() - base, r.commit]),
        [
          ["scheduler", 0, 60_000, "32bde8a885d9"],
          ["worker", 0, 60_000, "32bde8a885d9"],
        ],
        "one row per process and instance, moved forward by each beat",
      );
      const lastBeat = base + 60_000;
      assert.deepEqual(await readStatuses(store, ["worker", "scheduler"], new Date(lastBeat + 89_999)), { worker: "up", scheduler: "up" });
      assert.deepEqual(await readStatuses(store, ["worker", "scheduler"], new Date(lastBeat + 90_000)), { worker: "down", scheduler: "down" });

      // A second Worker instance keeps the process up although the first one stopped: the newest heartbeat counts.
      await store.beat({ process: "worker", instance: "pg-test-worker:2", startedAt: new Date(lastBeat + 80_000), at: new Date(lastBeat + 80_000), commit: "32bde8a885d9" });
      assert.deepEqual(await readStatuses(store, ["worker", "scheduler"], new Date(lastBeat + 120_000)), { worker: "up", scheduler: "down" });
    });
  } finally {
    await pool.end();
  }
});

test("a late beat with an older time does not move a heartbeat back; started_at stays the instance's start", { skip }, async () => {
  const pool = await openPool();
  try {
    await asAppRolledBack(pool, async (q) => {
      const store = createPgHeartbeatStore({ query: q });
      const base = await clockBase(q);
      const beat = (atMs: number, commit = "c1") => store.beat({ process: "scheduler", instance: "pg-test-sched:1", startedAt: new Date(base), at: new Date(base + atMs), commit });
      await beat(30_000);
      await beat(10_000, "c2");
      const row = (await q("SELECT started_at, at, commit FROM process_heartbeats WHERE process = 'scheduler' AND instance = 'pg-test-sched:1'")).rows[0];
      assert.equal(new Date(row?.at as Date).getTime(), base + 30_000);
      assert.equal(new Date(row?.started_at as Date).getTime(), base);
      assert.equal(row?.commit, "c2");
      assert.equal((await store.newest()).scheduler?.getTime(), base + 30_000);
    });
  } finally {
    await pool.end();
  }
});

test("ap_app may read and upsert heartbeats only: no delete, no operator tables, and the table checks hold", { skip }, async () => {
  const pool = await openPool();
  try {
    await asAppRolledBack(pool, async (q, fails) => {
      const base = new Date(await clockBase(q)).toISOString();
      await fails("DELETE FROM process_heartbeats WHERE instance = 'x'", [], "42501");
      await fails("SELECT 1 FROM operators", [], "42501");
      await fails("SELECT 1 FROM ops_sessions", [], "42501");
      await fails("SELECT 1 FROM ops_audit", [], "42501");
      const ins = "INSERT INTO process_heartbeats (process, instance, started_at, at, commit) VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5)";
      await fails(ins, ["mailer", "i:1", base, base, "c1"], "23514");
      await fails(ins, ["worker", "has space", base, base, "c1"], "23514");
      await fails(ins, ["worker", "i:1", base, base, "commit with text; DROP"], "23514");
      await fails(ins, ["worker", "i:1", base, new Date(Date.parse(base) - 1000).toISOString(), "c1"], "23514");
    });
  } finally {
    await pool.end();
  }
});
