// Scheduler jobs with a fake Clock (AC-R32.6, AC-R13.2b). No database: the jobs table is a recording fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tick } from "../../src/scheduler.ts";
import type { ClaimedJob } from "../../src/platform/jobs/index.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import {
  DEMO_CLEANUP_QUEUE, REVIVAL_QUEUE, demoCleanupHandler, revivalDailyHandler, schedulerJobSchedules, type DemoCopyStore, type RevivalJobStore,
} from "../../src/modules/scheduler-jobs/index.ts";
import { createPgDemoCopyStore } from "../../src/modules/scheduler-jobs/pg-store.ts";
import type { Opportunity } from "../../src/modules/revival/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";

function jobsTable() {
  const keys = new Set<string>();
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (!sql.startsWith("INSERT INTO jobs")) return { rows: [] };
      const k = `${params[0]}|${params[1]}|${params[3]}`;
      if (keys.has(k)) return { rows: [] };
      keys.add(k);
      return { rows: [{ id: k }] };
    },
  };
  return { client, keys };
}

test("tick enqueues the daily and hourly jobs once per period", async () => {
  const { client, keys } = jobsTable();
  const t0 = new Date("2026-12-01T09:05:00Z");
  assert.equal(await tick(client, WS, schedulerJobSchedules, t0), 2);
  assert.equal(await tick(client, WS, schedulerJobSchedules, new Date("2026-12-01T09:55:00Z")), 0);
  // Next hour, same day: only the hourly job.
  assert.equal(await tick(client, WS, schedulerJobSchedules, new Date("2026-12-01T10:00:00Z")), 1);
  // Next day: both.
  assert.equal(await tick(client, WS, schedulerJobSchedules, new Date("2026-12-02T00:00:00Z")), 2);
  assert.deepEqual([...keys].map((k) => k.split("|").slice(1).join("|")).sort(), [
    `${DEMO_CLEANUP_QUEUE}|hourly:2026-12-01T09`, `${DEMO_CLEANUP_QUEUE}|hourly:2026-12-01T10`, `${DEMO_CLEANUP_QUEUE}|hourly:2026-12-02T00`,
    `${REVIVAL_QUEUE}|daily:2026-12-01`, `${REVIVAL_QUEUE}|daily:2026-12-02`,
  ].sort());
});

const job = (queue: string, workspaceId = WS): ClaimedJob => ({ id: "j", workspaceId, queue, payload: {}, idempotencyKey: "k", attempts: 1, leaseToken: "t" });
const tx = { query: async () => ({ rows: [] }) };

function demoStore(expiry: Record<string, string>, failOn: string[] = []) {
  const deleted: string[] = [];
  const store: DemoCopyStore = {
    // Mirrors expired_demo_workspaces(): expiry at or before `at`.
    listExpired: async (at) => Object.entries(expiry).filter(([, e]) => new Date(e).getTime() <= at.getTime()).map(([id]) => id),
    delete: async (id) => {
      if (failOn.includes(id)) throw new Error("boom");
      deleted.push(id);
      delete expiry[id];
    },
  };
  return { store, deleted };
}

test("hourly cleanup deletes only copies at or past 24 hours", async () => {
  const created = new Date("2026-12-01T10:00:00Z");
  const expiresAt = new Date(created.getTime() + 24 * 3_600_000).toISOString();
  const { store, deleted } = demoStore({ a: expiresAt, b: "2026-12-02T10:00:01Z", c: "2026-12-01T00:00:00Z" });
  let clock = new Date("2026-12-02T09:59:59Z");
  const handler = demoCleanupHandler({ store, now: () => clock });
  await handler(job(DEMO_CLEANUP_QUEUE, "ffffffff-ffff-4fff-8fff-ffffffffffff"), tx);
  assert.deepEqual(deleted, ["c"]);
  clock = new Date("2026-12-02T10:00:00Z");
  await handler(job(DEMO_CLEANUP_QUEUE, "ffffffff-ffff-4fff-8fff-ffffffffffff"), tx);
  assert.deepEqual(deleted, ["c", "a"]);
  clock = new Date("2026-12-02T11:00:00Z");
  await handler(job(DEMO_CLEANUP_QUEUE, "ffffffff-ffff-4fff-8fff-ffffffffffff"), tx);
  assert.deepEqual(deleted, ["c", "a", "b"]);
});

test("a failing copy does not stop the others and the job fails to retry", async () => {
  const { store, deleted } = demoStore({ a: "2026-12-01T00:00:00Z", b: "2026-12-01T00:00:00Z", c: "2026-12-01T00:00:00Z" }, ["a"]);
  const handler = demoCleanupHandler({ store, now: () => new Date("2026-12-02T00:00:00Z") });
  await assert.rejects(() => handler(job(DEMO_CLEANUP_QUEUE), tx), /demo cleanup failed for 1 item/);
  assert.deepEqual(deleted, ["b", "c"]);
});

test("cleanup skips the workspace that owns the running job", async () => {
  const { store, deleted } = demoStore({ [WS]: "2026-12-01T00:00:00Z", other: "2026-12-01T00:00:00Z" });
  await demoCleanupHandler({ store, now: () => new Date("2026-12-02T00:00:00Z") })(job(DEMO_CLEANUP_QUEUE), tx);
  assert.deepEqual(deleted, ["other"]);
});

test("pg demo store lists through the definer function and refuses to delete", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const store = createPgDemoCopyStore({ query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: [{ id: "x" }] }) });
  assert.deepEqual(await store.listExpired(new Date("2026-12-02T00:00:00Z")), ["x"]);
  assert.match(calls[0].sql, /expired_demo_workspaces\(\$1::timestamptz\)/);
  assert.deepEqual(calls[0].params, ["2026-12-02T00:00:00.000Z"]);
  await assert.rejects(() => store.delete("x"), /not implemented/);
});

const opp = (id: string, over: Partial<Opportunity> = {}): Opportunity => ({
  id, personId: "p", status: "open", stage: "quoted", lastInteractionAt: "2026-09-01T00:00:00Z", lastMessageFrom: "them", lastMessageClearNo: false,
  messageCount: 6, meetingCount: 1, valueQuoted: 50000, recent: [{ id: "s1", text: "Please send the quote" } as never], ...over,
});

function revivalStore(opps: Opportunity[], failSave: string[] = []) {
  const saved: Record<string, { stallReason: string; revivalScore: number }> = {};
  const store: RevivalJobStore = {
    context: async (w) => ({ workspaceId: w, clockOffsetDays: 0, stallWindowDays: 45 }),
    listOpen: async () => opps,
    saveAssessment: async (_w, id, a) => {
      if (failSave.includes(id)) throw new Error("save failed");
      saved[id] = a;
    },
  };
  return { store, saved };
}

const gateway: Gateway = {
  run: (async () => ({ reason: "timing", quote: "after Diwali", sourceId: "s1", confidence: "high" })) as Gateway["run"],
  estimateBatchCost: () => null,
};
const system = () => new Date("2026-12-01T00:00:00Z");

test("daily job scores only stalled open opportunities", async () => {
  const { store, saved } = revivalStore([
    opp("stalled"), opp("fresh", { lastInteractionAt: "2026-11-25T00:00:00Z" }), opp("won", { status: "won" }), opp("no", { lastMessageClearNo: true }),
  ]);
  await revivalDailyHandler({ store, gateway, system })(job(REVIVAL_QUEUE), tx);
  assert.deepEqual(Object.keys(saved), ["stalled"]);
  assert.equal(saved.stalled.stallReason, "timing");
  assert.ok(saved.stalled.revivalScore > 0 && saved.stalled.revivalScore <= 100);
});

test("daily job: a failing opportunity does not stop the rest", async () => {
  const { store, saved } = revivalStore([opp("a"), opp("b"), opp("c")], ["a"]);
  await assert.rejects(() => revivalDailyHandler({ store, gateway, system })(job(REVIVAL_QUEUE), tx), /revival scoring failed for 1 item/);
  assert.deepEqual(Object.keys(saved), ["b", "c"]);
});
