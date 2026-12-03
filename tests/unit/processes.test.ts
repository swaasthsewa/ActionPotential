// Entry wiring: runProcesses, the Postgres workspace lister and the entry's start-up gate. Fakes only (AC-R32.3, AC-R32.4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runProcesses } from "../../src/processes.ts";
import { createPgWorkspaceLister } from "../../src/modules/scheduler-jobs/pg-store.ts";
import type { Handler } from "../../src/platform/jobs/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";

function setup(opts: { purge?: boolean; failList?: boolean } = {}) {
  const controller = new AbortController();
  const sql: string[] = [];
  const errors: string[] = [];
  let jobsLeft = 1;
  const ran: string[] = [];
  const handler: Handler = async (job) => { ran.push(job.queue); };
  const client = {
    query: async (s: string) => {
      sql.push(s);
      if (s.includes("claim_job")) {
        if (jobsLeft === 0) return { rows: [] };
        jobsLeft--;
        return { rows: [{ id: "j1", workspace_id: WS, queue: "q", payload: {}, idempotency_key: "k", attempts: 1, lease_token: "t" }] };
      }
      if (s.includes("purge_expired_sessions")) return { rows: [{ purge_expired_sessions: 0 }] };
      return { rows: [{ id: "x" }] };
    },
  };
  let sleeps = 0;
  const run = runProcesses({
    composition: { handlers: { q: handler }, schedules: [{ queue: "q", keyFor: () => "k1" }] },
    client,
    listWorkspaceIds: async () => { if (opts.failList) throw new Error("list down"); return [WS, WS2]; },
    now: () => new Date("2026-12-01T00:00:00Z"),
    // Each loop sleeps once, then the signal aborts, so every loop has run at least one iteration.
    sleep: async () => { if (++sleeps >= 3) controller.abort(); },
    signal: controller.signal,
    onError: (what, e) => errors.push(`${what}:${(e as Error).message}`),
    purgeSessionsEveryMs: opts.purge ? 1000 : undefined,
  });
  return { run, sql, errors, ran };
}

test("the Worker runs a claimed job and the Scheduler enqueues for every listed workspace, then both stop on abort", async () => {
  const t = setup();
  await t.run;
  assert.deepEqual(t.ran, ["q"]);
  assert.ok(t.sql.filter((s) => s.includes("INSERT INTO jobs")).length >= 2);
  assert.deepEqual(t.errors, []);
});

test("the session purge runs when an interval is set and not otherwise", async () => {
  const on = setup({ purge: true });
  await on.run;
  assert.ok(on.sql.some((s) => s.includes("purge_expired_sessions")));
  const off = setup();
  await off.run;
  assert.ok(!off.sql.some((s) => s.includes("purge_expired_sessions")));
});

test("a failing workspace listing is reported and the Worker keeps running", async () => {
  const t = setup({ failList: true });
  await t.run;
  assert.ok(t.errors.length >= 1 && t.errors.every((e) => e === "scheduler:list down"));
  assert.deepEqual(t.ran, ["q"]);
});

test("createPgWorkspaceLister pages by id until a short page", async () => {
  const calls: unknown[][] = [];
  const first = Array.from({ length: 500 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }));
  const lister = createPgWorkspaceLister({
    query: async (sql: string, params: unknown[] = []) => {
      assert.match(sql, /list_workspace_ids\(\$1::uuid, \$2::integer\)/);
      calls.push(params);
      return { rows: calls.length === 1 ? first : [{ id: WS }] };
    },
  });
  const ids = await lister();
  assert.equal(ids.length, 501);
  assert.deepEqual(calls[0], [null, 500]);
  assert.deepEqual(calls[1], [first[499].id, 500]);
});

test("package.json starts the entry", () => {
  assert.match(readFileSync("package.json", "utf8"), /"start:worker": "node --experimental-strip-types src\/main-worker\.ts"/);
});

// CR1-R54.1: the entry runs the Worker and the Scheduler, so it writes both heartbeats on the injected Clock.
test("with a heartbeat store the entry beats as worker and scheduler and reports a failed beat as heartbeat", async () => {
  const controller = new AbortController();
  const beats: string[] = [];
  const errors: string[] = [];
  let sleeps = 0;
  let fail = true;
  await runProcesses({
    composition: { handlers: {}, schedules: [] },
    client: { query: async () => ({ rows: [] }) },
    listWorkspaceIds: async () => [],
    now: () => new Date("2026-12-01T00:00:00Z"),
    // Stops once both heartbeats are written (a safety cap stops a broken loop).
    sleep: async () => { if (beats.length >= 2 || ++sleeps > 50) controller.abort(); },
    signal: controller.signal,
    onError: (what, e) => errors.push(`${what}:${(e as Error).message}`),
    heartbeat: {
      store: {
        beat: async (h) => {
          if (fail) { fail = false; throw new Error("beat refused"); }
          beats.push(`${h.process}@${h.at.toISOString()}:${h.instance}:${h.commit}`);
        },
      },
      instance: "worker-host:abc",
      commit: "32bde8a885d9",
    },
  });
  assert.deepEqual(errors, ["heartbeat:beat refused"]);
  assert.deepEqual(beats, ["worker@2026-12-01T00:00:00.000Z:worker-host:abc:32bde8a885d9", "scheduler@2026-12-01T00:00:00.000Z:worker-host:abc:32bde8a885d9"]);
});
