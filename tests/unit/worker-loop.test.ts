// Worker and Scheduler run loops, pg client factory (AC-R32.3, AC-R32.4). Fakes only; nothing here touches Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { abortOnSignals, abortableSleep, runWorker } from "../../src/worker.ts";
import { runScheduler, type Schedule } from "../../src/scheduler.ts";
import { createPgClient, type PgModuleLike } from "../../src/pg-client.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import type { RunDeps } from "../../src/platform/jobs/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";

function claimClient(jobs: number, opts: { failFirst?: boolean } = {}) {
  let left = jobs;
  let failed = false;
  const log: string[] = [];
  const client = {
    query: async (sql: string) => {
      log.push(sql.split(" ")[0]);
      if (sql.includes("claim_job")) {
        if (opts.failFirst && !failed) { failed = true; throw new Error("db down"); }
        if (left === 0) return { rows: [] };
        left--;
        return { rows: [{ id: `j${left}`, workspace_id: WS, queue: "q", payload: {}, idempotency_key: "k", attempts: 1, lease_token: "t" }] };
      }
      return { rows: [{ id: "x" }] };
    },
  };
  return { client, log };
}

const deps = (handled: string[], onHandle?: () => void): RunDeps => ({
  handlers: { q: async (job) => { handled.push(job.id); onHandle?.(); } },
  now: () => new Date("2026-12-01T00:00:00Z"),
});

test("the worker loop runs every due job, sleeps when idle, and returns after abort", async () => {
  const ac = new AbortController();
  const handled: string[] = [];
  const sleeps: number[] = [];
  const { client } = claimClient(3);
  await runWorker({ client, deps: deps(handled), pollMs: 250, signal: ac.signal, sleep: async (ms) => { sleeps.push(ms); ac.abort(); } });
  assert.equal(handled.length, 3);
  assert.deepEqual(sleeps, [250]);
});

test("after abort the job in progress finishes and no further job is claimed", async () => {
  const ac = new AbortController();
  const handled: string[] = [];
  const { client } = claimClient(5);
  await runWorker({ client, deps: deps(handled, () => ac.abort()), signal: ac.signal, sleep: async () => {} });
  assert.equal(handled.length, 1);
});

test("an aborted signal claims nothing", async () => {
  const ac = new AbortController();
  ac.abort();
  const { client, log } = claimClient(2);
  await runWorker({ client, deps: deps([]), signal: ac.signal, sleep: async () => {} });
  assert.deepEqual(log, []);
});

test("a failing claim is reported and the loop keeps going", async () => {
  const ac = new AbortController();
  const errors: unknown[] = [];
  const handled: string[] = [];
  const { client } = claimClient(1, { failFirst: true });
  let sleeps = 0;
  await runWorker({
    client, deps: deps(handled), signal: ac.signal,
    sleep: async () => { if (++sleeps === 2) ac.abort(); },
    onLoopError: (e) => errors.push(e),
  });
  assert.equal(errors.length, 1);
  assert.equal(handled.length, 1);
});

test("abortOnSignals aborts on the first signal and removes its listeners", () => {
  const handlers = new Map<string, () => void>();
  const target = {
    once: (e: string, l: () => void) => { handlers.set(e, l); },
    off: (e: string) => { handlers.delete(e); },
  };
  const ac = new AbortController();
  const off = abortOnSignals(ac, target);
  assert.deepEqual([...handlers.keys()].sort(), ["SIGINT", "SIGTERM"]);
  handlers.get("SIGTERM")!();
  assert.equal(ac.signal.aborted, true);
  off();
  assert.equal(handlers.size, 0);
});

test("abortableSleep ends early on abort", async () => {
  const ac = new AbortController();
  const p = abortableSleep(60_000, ac.signal);
  ac.abort();
  await p;
  await abortableSleep(60_000, ac.signal);
});

const schedules: Schedule[] = [{ queue: "q", keyFor: (at) => `d:${at.toISOString().slice(0, 10)}` }];

function enqueueClient(failFor?: string) {
  const rows: string[] = [];
  let current = "";
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("set_config")) current = String(params[0]);
      if (sql.startsWith("INSERT INTO jobs")) {
        if (current === failFor) throw new Error("boom");
        rows.push(current);
        return { rows: [{ id: "j" }] };
      }
      return { rows: [] };
    },
  };
  return { client, rows };
}

test("the scheduler enqueues for every workspace each interval and stops on abort", async () => {
  const ac = new AbortController();
  const { client, rows } = enqueueClient();
  const sleeps: number[] = [];
  await runScheduler({
    client, schedules, listWorkspaceIds: async () => [WS, WS2], now: () => new Date("2026-12-01T10:00:00Z"),
    intervalMs: 5000, signal: ac.signal, sleep: async (ms) => { sleeps.push(ms); ac.abort(); },
  });
  assert.deepEqual(rows, [WS, WS2]);
  assert.deepEqual(sleeps, [5000]);
});

test("one failing workspace is reported and the others still tick", async () => {
  const ac = new AbortController();
  const { client, rows } = enqueueClient(WS);
  const errors: Array<string | undefined> = [];
  await runScheduler({
    client, schedules, listWorkspaceIds: async () => [WS, WS2], now: () => new Date("2026-12-01T10:00:00Z"),
    signal: ac.signal, sleep: async () => { ac.abort(); }, onLoopError: (_e, id) => errors.push(id),
  });
  assert.deepEqual(rows, [WS2]);
  assert.deepEqual(errors, [WS]);
});

test("a failing workspace listing is reported and the loop continues", async () => {
  const ac = new AbortController();
  const { client } = enqueueClient();
  const errors: unknown[] = [];
  await runScheduler({
    client, schedules, listWorkspaceIds: async () => { throw new Error("no"); }, now: () => new Date("2026-12-01T10:00:00Z"),
    signal: ac.signal, sleep: async () => { ac.abort(); }, onLoopError: (e) => errors.push(e),
  });
  assert.equal(errors.length, 1);
});

test("createPgClient builds a pool from DATABASE_URL, autocommits through pool.query, and closes it", async () => {
  const seen: { opts?: unknown; queries: string[]; ended: boolean; errorHook?: (e: unknown) => void } = { queries: [], ended: false };
  const mod: PgModuleLike = {
    Pool: class {
      constructor(opts: unknown) { seen.opts = opts; }
      async connect() { return { query: async () => ({}), release: () => {} }; }
      async query(sql: string) { seen.queries.push(sql); return { rows: [] }; }
      async end() { seen.ended = true; }
      on(_e: "error", l: (e: unknown) => void) { seen.errorHook = l; }
    },
  };
  const config = parseEnv({
    NODE_ENV: "test", APP_BASE_URL: "http://localhost:3000", DATABASE_URL: "postgres://u:p@localhost:5432/db",
    AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32),
  });
  const errors: unknown[] = [];
  const pg = await createPgClient(config, { load: async () => mod, onError: (e) => errors.push(e) });
  assert.equal((seen.opts as { connectionString: string }).connectionString, "postgres://u:p@localhost:5432/db");
  await pg.client.query("SELECT 1");
  assert.deepEqual(seen.queries, ["SELECT 1"]);
  seen.errorHook?.(new Error("idle"));
  assert.equal(errors.length, 1);
  await pg.close();
  assert.equal(seen.ended, true);
});
