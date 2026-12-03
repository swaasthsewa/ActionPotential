// Entry wiring: runProcesses (the Worker process only since CR-02 W3-L2), the Postgres workspace lister and the entries' start-up
// scripts. Fakes only (AC-R32.3, AC-R32.4, CR2-R36.2). The Scheduler process is tested in tests/unit/main-scheduler.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runProcesses } from "../../src/processes.ts";
import { createPgWorkspaceLister } from "../../src/modules/scheduler-jobs/pg-store.ts";
import type { Handler } from "../../src/platform/jobs/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";

function setup() {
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
      return { rows: [{ id: "x" }] };
    },
  };
  let sleeps = 0;
  const run = runProcesses({
    composition: { handlers: { q: handler } },
    client,
    now: () => new Date("2026-12-01T00:00:00Z"),
    // The loop sleeps, then the signal aborts, so it has run at least one iteration.
    sleep: async () => { if (++sleeps >= 2) controller.abort(); },
    signal: controller.signal,
    onError: (what, e) => errors.push(`${what}:${(e as Error).message}`),
  });
  return { run, sql, errors, ran };
}

test("CR2-R36.2: the Worker process runs a claimed job and never enqueues a schedule or purges sessions, then stops on abort", async () => {
  const t = setup();
  await t.run;
  assert.deepEqual(t.ran, ["q"]);
  assert.equal(t.sql.some((s) => s.includes("INSERT INTO jobs")), false, "the Scheduler process enqueues, not the Worker");
  assert.equal(t.sql.some((s) => s.includes("purge_expired_sessions")), false);
  assert.deepEqual(t.errors, []);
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

test("package.json starts both entries", () => {
  const pkg = readFileSync("package.json", "utf8");
  assert.match(pkg, /"start:worker": "node --experimental-strip-types src\/main-worker\.ts"/);
  assert.match(pkg, /"start:scheduler": "node --experimental-strip-types src\/main-scheduler\.ts"/);
});

// CR1-R54.1: the Worker process writes the worker heartbeat on the injected Clock (the Scheduler beats as itself).
test("with a heartbeat store the Worker beats as worker only and reports a failed beat as heartbeat", async () => {
  const controller = new AbortController();
  const beats: string[] = [];
  const errors: string[] = [];
  let sleeps = 0;
  let fail = true;
  await runProcesses({
    composition: { handlers: {} },
    client: { query: async () => ({ rows: [] }) },
    now: () => new Date("2026-12-01T00:00:00Z"),
    // Stops once a heartbeat is written (a safety cap stops a broken loop).
    sleep: async () => { if (beats.length >= 1 || ++sleeps > 50) controller.abort(); },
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
  assert.deepEqual(beats, ["worker@2026-12-01T00:00:00.000Z:worker-host:abc:32bde8a885d9"]);
});
