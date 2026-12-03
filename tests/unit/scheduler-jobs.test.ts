// Scheduler jobs with a fake Clock (AC-R32.6, AC-R13.2b). No database: the jobs table is a recording fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tick } from "../../src/scheduler.ts";
import { callHandler, isStaged, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import type { Gateway } from "../../src/platform/ai-gateway/index.ts";
import {
  DEMO_CLEANUP_QUEUE, LEDGER_CHECKPOINT_QUEUE, REVIVAL_QUEUE, DemoCopyGone, DemoCopyNotDue, demoCleanupHandler, revivalDailyHandler, schedulerJobSchedules, type DemoCopyStore, type RevivalJobStore,
  MAX_CLEANUP_PAGES,
} from "../../src/modules/scheduler-jobs/index.ts";
import { CARD_PHOTO_PURGE_QUEUE } from "../../src/modules/capture/photo-purge.ts";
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
  // Daily revival, hourly demo cleanup, the daily card photo purge (CR1-R34.4) and the hourly ledger checkpoint (AC-R32.7).
  assert.equal(await tick(client, WS, schedulerJobSchedules, t0), 4);
  assert.equal(await tick(client, WS, schedulerJobSchedules, new Date("2026-12-01T09:55:00Z")), 0);
  // Next hour, same day: only the two hourly jobs.
  assert.equal(await tick(client, WS, schedulerJobSchedules, new Date("2026-12-01T10:00:00Z")), 2);
  // Next day: all four.
  assert.equal(await tick(client, WS, schedulerJobSchedules, new Date("2026-12-02T00:00:00Z")), 4);
  assert.deepEqual([...keys].map((k) => k.split("|").slice(1).join("|")).sort(), [
    `${DEMO_CLEANUP_QUEUE}|hourly:2026-12-01T09`, `${DEMO_CLEANUP_QUEUE}|hourly:2026-12-01T10`, `${DEMO_CLEANUP_QUEUE}|hourly:2026-12-02T00`,
    `${LEDGER_CHECKPOINT_QUEUE}|hourly:2026-12-01T09`, `${LEDGER_CHECKPOINT_QUEUE}|hourly:2026-12-01T10`, `${LEDGER_CHECKPOINT_QUEUE}|hourly:2026-12-02T00`,
    `${REVIVAL_QUEUE}|daily:2026-12-01`, `${REVIVAL_QUEUE}|daily:2026-12-02`,
    `${CARD_PHOTO_PURGE_QUEUE}|daily:2026-12-01`, `${CARD_PHOTO_PURGE_QUEUE}|daily:2026-12-02`,
  ].sort());
});

const job = (queue: string, workspaceId = WS): ClaimedJob => ({ id: "j", workspaceId, queue, payload: {}, idempotencyKey: "k", attempts: 1, leaseToken: "t" });
const tx = { query: async () => ({ rows: [] }) };

function demoStore(expiry: Record<string, string>, failOn: string[] = [], page = Infinity) {
  const deleted: string[] = [];
  const store: DemoCopyStore = {
    // Mirrors expired_demo_workspaces(): expiry at or before `at`.
    listExpired: async (at, skip = []) =>
      Object.entries(expiry).filter(([id, e]) => new Date(e).getTime() <= at.getTime() && !skip.includes(id)).map(([id]) => id).slice(0, page),
    delete: async (id) => {
      if (failOn.includes(id)) throw new Error("boom");
      if (!(id in expiry)) throw new DemoCopyGone();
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

test("cleanup run for two workspaces over the same list is idempotent", async () => {
  const expiry = { a: "2026-12-01T00:00:00Z", b: "2026-12-01T00:00:00Z" };
  const { store, deleted } = demoStore(expiry);
  // A stale list: both runs saw a and b before either deleted them.
  const stale = ["a", "b"];
  const racing: DemoCopyStore = { ...store, listExpired: async (at, skip = []) => (Object.keys(expiry).length ? stale.filter((i) => !skip.includes(i)) : []) };
  const h = demoCleanupHandler({ store: racing, now: () => new Date("2026-12-02T00:00:00Z") });
  await h(job(DEMO_CLEANUP_QUEUE, "w1"), tx);
  await h(job(DEMO_CLEANUP_QUEUE, "w2"), tx); // a and b are gone: DemoCopyGone, not a failure
  assert.deepEqual(deleted, ["a", "b"]);
});

test("failed ids are skipped so a full page of failures cannot starve later copies", async () => {
  const old = "2026-12-01T00:00:00Z";
  const { store, deleted } = demoStore({ f1: old, f2: old, g1: "2026-12-01T01:00:00Z", g2: "2026-12-01T02:00:00Z" }, ["f1", "f2"], 2);
  await assert.rejects(() => demoCleanupHandler({ store, now: () => new Date("2026-12-02T00:00:00Z") })(job(DEMO_CLEANUP_QUEUE), tx), /demo cleanup failed for 2 item/);
  assert.deepEqual(deleted, ["g1", "g2"]);
});

test("a lone expired copy whose own workspace runs the job is left, then removed by another workspace's job", async () => {
  const { store, deleted } = demoStore({ [WS]: "2026-12-01T00:00:00Z" });
  const h = demoCleanupHandler({ store, now: () => new Date("2026-12-02T00:00:00Z") });
  await h(job(DEMO_CLEANUP_QUEUE), tx); // no failure, no deletion
  assert.deepEqual(deleted, []);
  await h(job(DEMO_CLEANUP_QUEUE, "other"), tx);
  assert.deepEqual(deleted, [WS]);
});

test("pg demo store lists through the definer function", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const store = createPgDemoCopyStore({ query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), { rows: [{ id: "x" }] }) });
  assert.deepEqual(await store.listExpired(new Date("2026-12-02T00:00:00Z")), ["x"]);
  assert.match(calls[0].sql, /expired_demo_workspaces\(\$1::timestamptz, \$2::integer\)/);
  assert.deepEqual(calls[0].params, ["2026-12-02T00:00:00.000Z", 100]);
  // Skipped ids widen the page and are dropped, so later ids stay reachable.
  assert.deepEqual(await store.listExpired(new Date("2026-12-02T00:00:00Z"), ["x"]), []);
  assert.deepEqual(calls[1].params, ["2026-12-02T00:00:00.000Z", 101]);
});

function purgeClient(result: () => { rows: unknown[] }) {
  const calls: { sql: string; params: unknown[] }[] = [];
  return { calls, client: { query: async (sql: string, params: unknown[] = []) => (calls.push({ sql, params }), result()) } };
}

test("pg demo store delete calls the purge function with the id", async () => {
  const { calls, client } = purgeClient(() => ({ rows: [{ counts: { people: 2, workspaces: 1 } }] }));
  await createPgDemoCopyStore(client).delete(WS);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /purge_demo_workspace\(\$1::uuid\)/);
  assert.deepEqual(calls[0].params, [WS]);
});

test("pg demo store delete throws DemoCopyGone when the function returns null", async () => {
  await assert.rejects(() => createPgDemoCopyStore(purgeClient(() => ({ rows: [{ counts: null }] })).client).delete(WS), DemoCopyGone);
  await assert.rejects(() => createPgDemoCopyStore(purgeClient(() => ({ rows: [] })).client).delete(WS), DemoCopyGone);
});

test("pg demo store maps the not-expired refusal to DemoCopyNotDue and propagates other 42501 errors", async () => {
  const refuse = (message: string) => purgeClient(() => { throw Object.assign(new Error(message), { code: "42501" }); }).client;
  await assert.rejects(() => createPgDemoCopyStore(refuse("workspace is not an expired demo copy")).delete(WS), DemoCopyNotDue);
  await assert.rejects(() => createPgDemoCopyStore(refuse("permission denied for table x")).delete(WS), /permission denied/);
});

test("cleanup treats DemoCopyNotDue as not a failure", async () => {
  const store: DemoCopyStore = { listExpired: async (_at, skip = []) => ["a"].filter((x) => !skip.includes(x)), delete: async () => { throw new DemoCopyNotDue(); } };
  await demoCleanupHandler({ store, now: () => new Date() })(job(DEMO_CLEANUP_QUEUE, "w1"), undefined as never);
});

test("pg demo store delete propagates a database error", async () => {
  const client = { query: async () => { throw new Error("workspace is not an expired demo copy"); } };
  await assert.rejects(() => createPgDemoCopyStore(client).delete(WS), /not an expired demo copy/);
});

test("pg demo store delete reports the id and counts only", async () => {
  const seen: unknown[][] = [];
  const { client } = purgeClient(() => ({ rows: [{ counts: { people: 2 }, display_name: "Asha" }] }));
  await createPgDemoCopyStore(client, (...args) => { seen.push(args); }).delete(WS);
  assert.deepEqual(seen, [[WS, { people: 2 }]]);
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
  await callHandler(revivalDailyHandler({ store, gateway, system }), job(REVIVAL_QUEUE), tx);
  assert.deepEqual(Object.keys(saved), ["stalled"]);
  assert.equal(saved.stalled.stallReason, "timing");
  assert.ok(saved.stalled.revivalScore > 0 && saved.stalled.revivalScore <= 100);
});

test("daily job: a failing opportunity does not stop the rest", async () => {
  const { store, saved } = revivalStore([opp("a"), opp("b"), opp("c")], ["a"]);
  await assert.rejects(() => callHandler(revivalDailyHandler({ store, gateway, system }), job(REVIVAL_QUEUE), tx), /revival scoring failed for 1 item/);
  assert.deepEqual(Object.keys(saved), ["b", "c"]);
});

test("CR-02 W3-L1: each stall reason is a job step, so a retry asks the AI only about what it has not read yet", async () => {
  const { store } = revivalStore([opp("a"), opp("b")]);
  let asked = 0;
  const counting: Gateway = { ...gateway, run: (async (...args: Parameters<Gateway["run"]>) => { asked++; return gateway.run(...args); }) as Gateway["run"] };
  const h = revivalDailyHandler({ store, gateway: counting, system });
  assert.ok(isStaged(h), "no transaction is held across the AI calls");
  const steps = new Map<string, unknown>();
  await callHandler(h, job(REVIVAL_QUEUE), tx, steps);
  await callHandler(h, job(REVIVAL_QUEUE), tx, steps);
  assert.equal(asked, 2, "one call per opportunity over both runs");
  assert.deepEqual([...steps.keys()].sort(), ["stall:a", "stall:b"]);
});

test("the failure message is capped, with the full count", async () => {
  const old = "2026-12-01T00:00:00Z";
  const ids = Array.from({ length: 30 }, (_, i) => `f${String(i).padStart(2, "0")}`);
  const { store } = demoStore(Object.fromEntries(ids.map((i) => [i, old])), ids, 100);
  const err = await demoCleanupHandler({ store, now: () => new Date("2026-12-02T00:00:00Z") })(job(DEMO_CLEANUP_QUEUE), tx).then(() => null, (e: Error) => e);
  assert.ok(err);
  assert.match(err.message, /failed for 30 item\(s\)/);
  assert.match(err.message, /and 25 more$/);
  assert.ok(err.message.length < 400);
});

test("one run stops after MAX_CLEANUP_PAGES pages", async () => {
  let calls = 0;
  let n = 0;
  const store: DemoCopyStore = { listExpired: async () => { calls++; return [`x${n++}`]; }, delete: async () => {} };
  await demoCleanupHandler({ store, now: () => new Date("2026-12-02T00:00:00Z") })(job(DEMO_CLEANUP_QUEUE), tx);
  assert.equal(calls, MAX_CLEANUP_PAGES);
});
