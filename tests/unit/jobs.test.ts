import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MAX_ATTEMPTS, backoffMs, claim, describeError, enqueue, errorCode, renewLease, runJob, type ClaimedJob, type Handler, type Scheduler } from "../../src/platform/jobs/index.ts";
import { drain } from "../../src/worker.ts";
import { tick } from "../../src/scheduler.ts";

const WS = "11111111-1111-4111-8111-111111111111";

// Fake client emulating the unique key and a claim queue.
function fake(opts: { leaseLost?: boolean } = {}) {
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
      if (sql.startsWith("UPDATE jobs")) return { rows: opts.leaseLost ? [] : [{ id: "j1" }] };
      return { rows: [] };
    },
  };
  return { client, log, queue };
}

const job = (attempts: number): ClaimedJob => ({ id: "j1", workspaceId: WS, queue: "q", payload: {}, idempotencyKey: "k", attempts, leaseToken: "tok" });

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
  queue.push({ id: "a", workspace_id: WS, queue: "q", payload: { x: 1 }, idempotency_key: "k", attempts: 1, lease_token: "t1" });
  queue.push({ id: "b", workspace_id: WS, queue: "q", payload: {}, idempotency_key: "k2", attempts: 1, lease_token: "t2" });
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
  await claim(client, { maxAttempts: 3, leaseSeconds: 60 });
  assert.deepEqual(calls, [[DEFAULT_MAX_ATTEMPTS, 300], [3, 60]]);
});

test("describeError masks emails and long digit runs, and truncates", () => {
  const m = describeError(new Error("bad row for a.b@example.com phone +91 98765 43210 at https://x.test/p?token=abc"));
  assert.doesNotMatch(m, /example\.com|98765|abc/);
  assert.ok(describeError(new Error("x".repeat(900))).length <= 500);
});

test("outcome UPDATEs carry the lease token; a lost lease is unsettled and never reported done", async () => {
  const ok = fake();
  assert.equal(await runJob(ok.client, job(1), { handlers: { q: async () => {} }, now: () => new Date(0) }), "done");
  const upd = ok.log.find((l) => l.sql.startsWith("UPDATE jobs"))!;
  assert.match(upd.sql, /AND lease_token = \$2 RETURNING id/);
  assert.equal(upd.params.at(-1), "tok");

  const cases: [ClaimedJob, Record<string, Handler>][] = [
    [job(1), { q: async () => {} }],
    [job(1), { q: async () => { throw new Error("boom"); } }],
    [job(5), { q: async () => { throw new Error("boom"); } }],
  ];
  for (const [j, handlers] of cases) {
    const { client } = fake({ leaseLost: true });
    const seen: unknown[] = [];
    const r = await runJob(client, j, { handlers, now: () => new Date(0), onError: (_j, e) => void seen.push(e) });
    assert.equal(r, "unsettled");
    assert.ok(seen.some((e) => /lease lost/.test(String(e))));
  }
});

test("renewLease calls renew_job_lease with job id, token and seconds", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const mk = (renewed: boolean) => ({ query: async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return { rows: [{ renewed }] }; } });
  assert.equal(await renewLease(mk(true), job(1), 120), true);
  assert.match(calls[0].sql, /renew_job_lease\(\$1::uuid, \$2::uuid, \$3::integer\)/);
  assert.deepEqual(calls[0].params, ["j1", "tok", 120]);
  assert.equal(await renewLease(mk(false), job(1)), false);
  assert.equal(calls[1].params[2], 300);
});

test("drain uses one maxAttempts for claim and runJob", async () => {
  const calls: unknown[][] = [];
  const rows = [{ id: "a", workspace_id: WS, queue: "q", payload: {}, idempotency_key: "k", attempts: 3, lease_token: "t" }];
  const client = {
    query: async (sql: string, p: unknown[] = []) => {
      if (sql.includes("claim_job")) { calls.push(p); return { rows: rows.splice(0, 1) }; }
      if (sql.startsWith("UPDATE jobs")) { calls.push([sql.match(/status = '(\w+)'/)![1]]); return { rows: [{ id: "a" }] }; }
      return { rows: [] };
    },
  };
  await drain(client, { handlers: { q: async () => { throw new Error("x"); } }, maxAttempts: 3, leaseSeconds: 90, now: () => new Date(0) });
  assert.deepEqual(calls, [[3, 90], ["failed"], [3, 90]]);
});

// Fake clock: advance(ms) fires every timer whose interval has elapsed, in order.
function fakeClock() {
  const timers: { every: number; next: number; fn: () => void; live: boolean }[] = [];
  let t = 0;
  const scheduler: Scheduler = {
    every(ms, fn) {
      const timer = { every: ms, next: t + ms, fn, live: true };
      timers.push(timer);
      return () => void (timer.live = false);
    },
  };
  const advance = async (ms: number) => {
    const end = t + ms;
    for (;;) {
      const due = timers.filter((x) => x.live && x.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      t = due.next;
      due.next += due.every;
      due.fn();
      await new Promise((r) => setImmediate(r));
    }
    t = end;
  };
  return { scheduler, advance, live: () => timers.filter((x) => x.live).length };
}

function renewClientFake(results: boolean[]) {
  const calls: unknown[][] = [];
  const client = {
    query: async (_sql: string, p: unknown[] = []) => {
      calls.push(p);
      return { rows: [{ renewed: results.length > 1 ? results.shift() : results[0] }] };
    },
  };
  return { client, calls };
}

test("the lease is renewed on a timer while the handler runs and the timer stops afterwards", async () => {
  const clock = fakeClock();
  const renew = renewClientFake([true]);
  const { client } = fake();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const run = runJob(client, job(1), {
    handlers: { q: () => gate },
    now: () => new Date(0),
    leaseSeconds: 90,
    scheduler: clock.scheduler,
    renewClient: renew.client,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(renew.calls.length, 0);
  await clock.advance(30_000);
  assert.equal(renew.calls.length, 1);
  assert.deepEqual(renew.calls[0], ["j1", "tok", 90]);
  await clock.advance(60_000);
  assert.equal(renew.calls.length, 3);
  release();
  assert.equal(await run, "done");
  assert.equal(clock.live(), 0);
  await clock.advance(120_000);
  assert.equal(renew.calls.length, 3);
});

test("renewal stops and is reported when the lease is lost", async () => {
  const clock = fakeClock();
  const renew = renewClientFake([true, false]);
  const errors: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const run = runJob(fake().client, job(1), {
    handlers: { q: () => gate },
    now: () => new Date(0),
    leaseSeconds: 90,
    scheduler: clock.scheduler,
    renewClient: renew.client,
    onError: (_j, e) => void errors.push((e as Error).message),
  });
  await clock.advance(30_000);
  await clock.advance(30_000);
  assert.equal(renew.calls.length, 2);
  assert.equal(clock.live(), 0);
  await clock.advance(90_000);
  assert.equal(renew.calls.length, 2);
  assert.deepEqual(errors, ["job lease lost while the handler was running"]);
  release();
  await run;
});

test("a renewal error is reported and renewal continues; without a scheduler nothing renews", async () => {
  const clock = fakeClock();
  const errors: unknown[] = [];
  let n = 0;
  const flaky = { query: async () => { if (++n === 1) throw new Error("pool down"); return { rows: [{ renewed: true }] }; } };
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const run = runJob(fake().client, job(1), {
    handlers: { q: () => gate }, now: () => new Date(0), leaseSeconds: 30,
    scheduler: clock.scheduler, renewClient: flaky, onError: (_j, e) => void errors.push(e),
  });
  await clock.advance(10_000);
  await clock.advance(10_000);
  assert.equal(n, 2);
  assert.equal(errors.length, 1);
  release();
  await run;
  const none = renewClientFake([true]);
  await runJob(fake().client, job(1), { handlers: { q: async () => {} }, now: () => new Date(0), renewClient: none.client });
  assert.equal(none.calls.length, 0);
});

// CR1-R54.2: the Jobs tab shows error codes, never message text. runJob stores a short code beside last_error.
test("errorCode turns a failure into a short code without its message", () => {
  const pgErr = Object.assign(new Error("permission denied for table people"), { code: "42501" });
  assert.equal(errorCode(pgErr), "pg_42501");
  assert.equal(errorCode(Object.assign(new Error("read ECONNRESET 10.0.0.1"), { code: "ECONNRESET" })), "econnreset");
  assert.equal(errorCode(Object.assign(new Error("x"), { code: "EPIPE" })), "epipe", "a five-letter Node code is not a SQLSTATE");
  assert.equal(errorCode(new TypeError("cannot read a@example.com")), "TypeError");
  class DemoCopyNotDue extends Error { constructor() { super("not due"); this.name = "DemoCopyNotDue"; } }
  assert.equal(errorCode(new DemoCopyNotDue()), "DemoCopyNotDue");
  assert.equal(errorCode(new Error("Priya Sharma +91 99999 01234")), "error");
  assert.equal(errorCode("a string"), "error");
  assert.equal(errorCode(null), "error");
  assert.equal(errorCode(Object.assign(new Error("x"), { name: "bad name; DROP" })), "error");
  assert.equal(errorCode(Object.assign(new Error("x"), { code: "not a code" })), "error");
  for (const c of ["pg_42501", "econnreset", "TypeError", "error"]) assert.match(c, /^[A-Za-z0-9_]{1,64}$/, "fits the jobs.error_code check");
});

test("runJob stores the code with the reason on retry and on failure, and clears both when done", async () => {
  const retry = fake();
  await runJob(retry.client, job(1), { handlers: { q: async () => { throw new TypeError("boom"); } }, now: () => new Date(0) });
  const queued = retry.log.find((l) => l.sql.includes("status = 'queued'"));
  assert.match(queued?.sql ?? "", /last_error = \$3, error_code = \$4 WHERE id = \$1 AND lease_token = \$5/);
  assert.deepEqual(queued?.params.slice(2), ["boom", "TypeError", "tok"]);
  const failed = fake();
  await runJob(failed.client, job(5), { handlers: { q: async () => { throw Object.assign(new Error("x"), { code: "23505" }); } }, now: () => new Date(0) });
  const f = failed.log.find((l) => l.sql.includes("status = 'failed'"));
  assert.deepEqual(f?.params.slice(1), ["x", "pg_23505", "tok"]);
  const done = fake();
  await runJob(done.client, job(1), { handlers: { q: async () => {} }, now: () => new Date(0) });
  assert.match(done.log.find((l) => l.sql.includes("status = 'done'"))?.sql ?? "", /last_error = NULL, error_code = NULL/);
});
