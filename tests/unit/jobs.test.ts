import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MAX_ATTEMPTS, backoffMs, claim, describeError, enqueue, runJob, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import { drain } from "../../src/worker.ts";
import { tick } from "../../src/scheduler.ts";

const WS = "11111111-1111-4111-8111-111111111111";

// Fake client emulating the unique key and a claim queue.
function fake() {
  const log: { sql: string; params: unknown[] }[] = [];
  const keys = new Set<string>();
  const queue: Record<string, unknown>[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      if (sql.startsWith("INSERT INTO jobs")) {
        const k = `${params[0]}|${params[1]}|${params[3]}`;
        if (keys.has(k)) return { rows: [] };
        keys.add(k);
        return { rows: [{ id: "j" }] };
      }
      if (sql.includes("claim_job")) return { rows: queue.splice(0, 1) };
      return { rows: [] };
    },
  };
  return { client, log, queue };
}

const job = (attempts: number): ClaimedJob => ({ id: "j1", workspaceId: WS, queue: "q", payload: {}, idempotencyKey: "k", attempts });

test("a repeated idempotency key enqueues once", async () => {
  const { client, log } = fake();
  assert.equal(await enqueue(client, { workspaceId: WS, queue: "q" }, "k1"), true);
  assert.equal(await enqueue(client, { workspaceId: WS, queue: "q" }, "k1"), false);
  assert.equal(await enqueue(client, { workspaceId: WS, queue: "q" }, "k2"), true);
  assert.match(log[0].sql, /ON CONFLICT \(workspace_id, queue, idempotency_key\) DO NOTHING/);
});

test("backoff grows, is capped, and jitter is injected", () => {
  const d = [1, 2, 3, 4].map((a) => backoffMs(a));
  assert.deepEqual(d, [1000, 2000, 4000, 8000]);
  assert.equal(backoffMs(30, { capMs: 60_000 }), 60_000);
  assert.equal(backoffMs(1, { random: () => 0.5 }), 1100);
  assert.equal(backoffMs(30, { capMs: 60_000, random: () => 0.99 }), 60_000);
});

test("a failing job schedules a retry with increasing backoff", async () => {
  const t0 = new Date("2026-12-01T00:00:00.000Z");
  const runAfters: string[] = [];
  for (const attempts of [1, 2, 3]) {
    const { client, log } = fake();
    const r = await runJob(client, job(attempts), { handlers: { q: async () => { throw new Error("boom"); } }, now: () => t0 });
    assert.equal(r, "retry");
    const upd = log.find((l) => l.sql.startsWith("UPDATE jobs SET status = 'queued'"))!;
    runAfters.push(upd.params[1] as string);
  }
  const ms = runAfters.map((s) => Date.parse(s) - t0.getTime());
  assert.deepEqual(ms, [1000, 2000, 4000]);
});

test("a job past max attempts is failed", async () => {
  const { client, log } = fake();
  const r = await runJob(client, job(5), { handlers: {}, now: () => new Date(0) });
  assert.equal(r, "failed");
  assert.ok(log.some((l) => l.sql.includes("status = 'failed'")));
});

test("a job runs in its own workspace and is marked done", async () => {
  const { client, log } = fake();
  let seen = "";
  const r = await runJob(client, job(1), { handlers: { q: async (j) => void (seen = j.workspaceId) }, now: () => new Date(0) });
  assert.equal(r, "done");
  assert.equal(seen, WS);
  const cfg = log.filter((l) => l.sql.includes("set_config"));
  assert.ok(cfg.length >= 2 && cfg.every((c) => c.params[0] === WS));
  assert.ok(log.some((l) => l.sql.includes("status = 'done'")));
});

test("claim maps columns and returns null when empty; worker drains the queue", async () => {
  const { client, queue } = fake();
  assert.equal(await claim(client), null);
  queue.push({ id: "a", workspace_id: WS, queue: "q", payload: { x: 1 }, idempotency_key: "k", attempts: 1 });
  queue.push({ id: "b", workspace_id: WS, queue: "q", payload: {}, idempotency_key: "k2", attempts: 1 });
  let ran = 0;
  const n = await drain(client, { handlers: { q: async () => void ran++ }, now: () => new Date(0) });
  assert.equal(n, 2);
  assert.equal(ran, 2);
});

test("scheduler only enqueues and is idempotent per tick", async () => {
  const { client, log } = fake();
  const s = [{ queue: "daily", keyFor: (d: Date) => `daily:${d.toISOString().slice(0, 10)}` }];
  const at = new Date("2026-12-01T05:00:00Z");
  assert.equal(await tick(client, WS, s, at), 1);
  assert.equal(await tick(client, WS, s, at), 0);
  assert.ok(log.every((l) => !l.sql.startsWith("UPDATE")));
});

test("a handler error is reported and stored masked and truncated in last_error", async () => {
  const { client, log } = fake();
  const seen: unknown[] = [];
  const err = new Error("fetch https://x.test/a?token=abc failed " + "z".repeat(900));
  const r = await runJob(client, job(1), { handlers: { q: async () => { throw err; } }, now: () => new Date(0), onError: (_j, e) => void seen.push(e) });
  assert.equal(r, "retry");
  assert.deepEqual(seen, [err]);
  const upd = log.find((l) => l.sql.includes("status = 'queued'"))!;
  const stored = upd.params[2] as string;
  assert.ok(stored.length <= 500);
  assert.ok(!stored.includes("token=abc") && stored.includes("?[masked]"));
  const failed = await runJob(fake().client, job(5), { handlers: {}, now: () => new Date(0) });
  assert.equal(failed, "failed");
});

test("failed bookkeeping does not throw out of runJob and is reported", async () => {
  const seen: unknown[] = [];
  const client = {
    query: async (sql: string) => {
      if (sql.startsWith("UPDATE jobs")) throw new Error("connection lost");
      return { rows: [] };
    },
  };
  const r = await runJob(client, job(1), { handlers: { q: async () => {} }, now: () => new Date(0), onError: (_j, e) => void seen.push(e) });
  assert.equal(r, "unsettled");
  assert.equal(seen.length, 1);
  assert.equal(await drain({ query: client.query }, { handlers: {}, now: () => new Date(0) }), 0);
});

test("a failed outcome UPDATE after a handler error is unsettled, not failed or retry", async () => {
  const client = { query: async (sql: string) => { if (sql.startsWith("UPDATE jobs")) throw new Error("down"); return { rows: [] }; } };
  const r = await runJob(client, job(5), { handlers: { q: async () => { throw new Error("boom"); } }, now: () => new Date(0) });
  assert.equal(r, "unsettled");
});

test("claim passes the attempt ceiling to claim_job", async () => {
  const calls: unknown[][] = [];
  const client = { query: async (_s: string, p: unknown[] = []) => { calls.push(p); return { rows: [] }; } };
  await claim(client);
  await claim(client, 3);
  assert.deepEqual(calls, [[DEFAULT_MAX_ATTEMPTS], [3]]);
});

test("describeError masks emails and long digit runs, and truncates", () => {
  const m = describeError(new Error("bad row for a.b@example.com phone +91 98765 43210 at https://x.test/p?token=abc"));
  assert.doesNotMatch(m, /example\.com|98765|abc/);
  assert.ok(describeError(new Error("x".repeat(900))).length <= 500);
});
