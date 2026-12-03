// CR-02 W3-L2 (CR2-R36.2, CR1-R50.7 CR-D07): the Scheduler runs as its own process. Fakes only.
// - runSchedulerProcess ticks every schedule for every listed workspace, purges sessions when asked, beats as `scheduler` only,
//   and never claims a job.
// - The Dockerfile's worker and scheduler targets start different entry points.
// - SCHEDULES holds each queue once, including the daily retention job (W3-L8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SCHEDULES, runSchedulerProcess } from "../../src/main-scheduler.ts";
import { schedulerJobSchedules, morningBriefCheck } from "../../src/modules/scheduler-jobs/index.ts";
import { RETENTION_QUEUE, dailyRetention } from "../../src/platform/jobs/retention.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";

function setup(opts: { purge?: boolean; failList?: boolean; beatFails?: boolean } = {}) {
  const controller = new AbortController();
  const sql: { text: string; params: unknown[] }[] = [];
  const errors: string[] = [];
  const beats: string[] = [];
  const client = {
    query: async (text: string, params: unknown[] = []) => {
      sql.push({ text, params });
      return { rows: [{ id: "x" }] };
    },
  };
  const run = runSchedulerProcess({
    client,
    schedules: [{ queue: "q", keyFor: () => "k1" }],
    listWorkspaceIds: async () => {
      if (opts.failList) throw new Error("list down");
      return [WS, WS2];
    },
    now: () => new Date("2026-12-04T00:00:00Z"),
    // The tick loop's first sleep (its 60-second interval) ends the run, so it has ticked every workspace once.
    sleep: async (ms) => {
      if (ms === 60_000) controller.abort();
    },
    signal: controller.signal,
    purgeSessionsEveryMs: opts.purge ? 1000 : undefined,
    heartbeat: {
      store: { beat: async (b) => { if (opts.beatFails) throw new Error("beat refused"); beats.push(`${b.process}@${b.instance}`); } },
      instance: "host-1",
      commit: "abc1234",
    },
    onError: (what, e) => errors.push(`${what}:${(e as Error).message}`),
  });
  return { run, sql, errors, beats };
}

test("CR2-R36.2: the Scheduler process enqueues for each workspace and never claims or runs a job", async () => {
  const s = setup();
  await s.run;
  const inserts = s.sql.filter((q) => q.text.startsWith("INSERT INTO jobs"));
  assert.ok(inserts.length >= 2);
  assert.deepEqual(new Set(inserts.map((q) => q.params[0])), new Set([WS, WS2]));
  assert.equal(s.sql.some((q) => q.text.includes("claim_job")), false, "no claim: the Worker runs the jobs");
  assert.equal(s.sql.some((q) => q.text.includes("purge_expired_sessions")), false, "no purge unless asked");
  assert.deepEqual(s.errors, []);
  assert.ok(s.beats.length >= 1);
  assert.ok(s.beats.every((b) => b === "scheduler@host-1"), "it beats as the scheduler only");
});

test("the Scheduler process purges sessions when asked, and keeps running when the listing or a beat fails", async () => {
  const s = setup({ purge: true, failList: true, beatFails: true });
  await s.run;
  assert.ok(s.sql.some((q) => q.text === "SELECT purge_expired_sessions()"));
  assert.ok(s.errors.includes("scheduler:list down"));
  assert.ok(s.errors.includes("heartbeat:beat refused"));
});

test("CR2-R36.2: the Dockerfile's worker and scheduler targets start their own entry points", () => {
  const d = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8");
  const cmdOf = (target: string): string => {
    const m = d.match(new RegExp(`^FROM runtime AS ${target}$\\n(?:#.*\\n|\\s*\\n)*CMD (.+)$`, "m"));
    assert.ok(m, `the ${target} target has a CMD`);
    return m[1];
  };
  assert.equal(cmdOf("worker"), '["node", "--experimental-strip-types", "src/main-worker.ts"]');
  assert.equal(cmdOf("scheduler"), '["node", "--experimental-strip-types", "src/main-scheduler.ts"]');
});

test("SCHEDULES ticks each queue once: the scheduler jobs, the morning brief check and the daily retention job", () => {
  const queues = SCHEDULES.map((s) => s.queue);
  assert.equal(new Set(queues).size, queues.length);
  assert.deepEqual(SCHEDULES, [...schedulerJobSchedules, morningBriefCheck, dailyRetention]);
  assert.ok(queues.includes(RETENTION_QUEUE));
  assert.equal(dailyRetention.keyFor(new Date("2026-12-04T23:59:00Z")), "daily:2026-12-04");
});
