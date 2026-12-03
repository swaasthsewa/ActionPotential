// CR-02 W3-L1 and W3-L2 (CR2-R36.1, CR2-P9, CR2-R36.2): staged job handlers, the Gateway's transaction guard and job priority,
// with a fake SQL client that counts open transactions. The Postgres side is tests/unit/jobs-staged-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  InsideJobTransaction, MAX_STEP_CHARS, PRIORITY, QUEUE_PRIORITY, assertNoJobTransaction, callHandler, enqueue, isStaged, jobTransactionOpen, priorityFor, runJob,
  staged, type ClaimedJob,
} from "../../src/platform/jobs/index.ts";
import { createGateway, type Purpose } from "../../src/platform/ai-gateway/index.ts";
import { CAPTURE_QUEUE } from "../../src/modules/capture/index.ts";
import { VOICE_QUEUE } from "../../src/modules/capture/pg-store.ts";
import { QUEUES } from "../../src/modules/extract/pipeline/index.ts";
import { DEMO_CLEANUP_QUEUE, MORNING_BRIEF_CHECK_QUEUE, MORNING_BRIEF_SEND_QUEUE, REVIVAL_QUEUE } from "../../src/modules/scheduler-jobs/index.ts";
import { CARD_PHOTO_PURGE_QUEUE } from "../../src/modules/capture/photo-purge.ts";
import { LEDGER_CHECKPOINT_QUEUE } from "../../src/modules/consent/checkpoint/index.ts";
import { RETENTION_QUEUE } from "../../src/platform/jobs/retention.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const job = (attempts = 1): ClaimedJob => ({ id: "22222222-2222-4222-8222-222222222222", workspaceId: WS, queue: "q", payload: {}, idempotencyKey: "k", attempts, leaseToken: "33333333-3333-4333-8333-333333333333" });

/** A fake client that keeps the job's steps and counts open transactions (BEGIN without COMMIT or ROLLBACK). */
function fake(initial: Record<string, { v?: unknown }> = {}, opts: { leaseLost?: boolean } = {}) {
  const steps: Record<string, { v?: unknown }> = { ...initial };
  const log: string[] = [];
  let open = 0;
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      log.push(sql);
      if (sql === "BEGIN") open++;
      if (sql === "COMMIT" || sql === "ROLLBACK") open--;
      if (sql.startsWith("SELECT steps FROM jobs")) return { rows: opts.leaseLost ? [] : [{ steps: JSON.parse(JSON.stringify(steps)) }] };
      if (sql.startsWith("SELECT steps -> $2::text AS done")) return { rows: opts.leaseLost ? [] : [{ done: steps[String(params[1])] ?? null }] };
      if (sql.startsWith("UPDATE jobs SET steps")) {
        if (opts.leaseLost) return { rows: [] };
        steps[String(params[1])] = JSON.parse(String(params[2]));
        return { rows: [{ id: "j" }] };
      }
      if (sql.startsWith("UPDATE jobs SET status")) return { rows: [{ id: "j" }] };
      return { rows: [] };
    },
  };
  return { client, steps, log, open: () => open };
}

const deps = (handler: Parameters<typeof runJob>[2]["handlers"][string], onError?: (e: unknown) => void) => ({
  handlers: { q: handler },
  now: () => new Date("2026-12-04T00:00:00Z"),
  onError: (_j: ClaimedJob, e: unknown) => onError?.(e),
});

test("CR2-P9: runJob opens no transaction around a staged handler; steps run with none open, tx and once with one", async () => {
  const f = fake();
  const seen: Record<string, number> = {};
  const r = await runJob(f.client, job(), deps(staged(async (_job, scope) => {
    seen.start = f.open();
    seen.tx = await scope.tx(async () => f.open());
    seen.step = await scope.step("ai", async () => f.open());
    seen.once = await scope.once("save", async () => f.open());
    seen.inside = await scope.tx(async () => (jobTransactionOpen() ? 1 : 0));
    seen.outside = jobTransactionOpen() ? 1 : 0;
  })));
  assert.equal(r, "done");
  assert.deepEqual(seen, { start: 0, tx: 1, step: 0, once: 1, inside: 1, outside: 0 });
  assert.equal(f.open(), 0);
});

test("CR2-R36.1: a retry returns finished steps and once results without running them again", async () => {
  const f = fake({ ai: { v: { summary: "stored" } }, save: { v: 7 } });
  let calls = 0;
  let out: unknown;
  let saved: unknown;
  const r = await runJob(f.client, job(2), deps(staged(async (_job, scope) => {
    out = await scope.step("ai", async () => {
      calls++;
      return { summary: "fresh" };
    });
    saved = await scope.once("save", async () => {
      calls++;
      return 8;
    });
  })));
  assert.equal(r, "done");
  assert.equal(calls, 0);
  assert.deepEqual(out, { summary: "stored" });
  assert.equal(saved, 7);
});

test("a step's result goes through JSON on the first run too, and is stored under its name", async () => {
  const f = fake();
  let first: unknown;
  await runJob(f.client, job(), deps(staged(async (_job, scope) => {
    first = await scope.step("dated", async () => ({ at: new Date("2026-12-04T00:00:00Z"), none: undefined, n: 1 }));
    await scope.step("nothing", async () => undefined);
  })));
  assert.deepEqual(first, { at: "2026-12-04T00:00:00.000Z", n: 1 }, "a Date becomes its ISO text and undefined fields go, exactly as on a retry");
  assert.deepEqual(f.steps.dated, { v: { at: "2026-12-04T00:00:00.000Z", n: 1 } });
  assert.deepEqual(f.steps.nothing, {});
});

test("a step or once inside a transaction is refused, and so is a bad name or an oversized result", async () => {
  const errors: unknown[] = [];
  const f = fake();
  const r = await runJob(f.client, job(5), { ...deps(staged(async (_job, scope) => {
    await scope.tx(async () => {
      await assert.rejects(scope.step("in", async () => 1), InsideJobTransaction);
      await assert.rejects(scope.once("in", async () => 1), InsideJobTransaction);
    });
    await assert.rejects(scope.step("bad name", async () => 1), /step name/);
    await assert.rejects(scope.step("big", async () => "x".repeat(MAX_STEP_CHARS)), /larger than/);
    throw new Error("done checking");
  }), (e) => errors.push(e)), maxAttempts: 5 });
  assert.equal(r, "failed");
  assert.match(String(errors[0]), /done checking/);
  assert.equal(f.steps.big, undefined);
});

test("a lost lease while recording a step fails the run: nothing is kept and the outcome is left alone", async () => {
  const f = fake({}, { leaseLost: true });
  const errors: unknown[] = [];
  let ran = 0;
  const r = await runJob(f.client, job(), deps(staged(async (_job, scope) => {
    await scope.step("ai", async () => {
      ran++;
      return 1;
    });
  }), (e) => errors.push(e)));
  assert.equal(ran, 0, "the stored steps could not be read, so the step did not run");
  assert.equal((errors[0] as Error).name, "JobLeaseLost");
  assert.equal(r, "retry");
});

test("a classic handler runs inside one transaction and is marked as such", async () => {
  const f = fake();
  let inside = false;
  let open = 0;
  assert.equal(await runJob(f.client, job(), deps(async () => {
    inside = jobTransactionOpen();
    open = f.open();
    assert.throws(() => assertNoJobTransaction("vision"), InsideJobTransaction);
  })), "done");
  assert.equal(inside, true);
  assert.equal(open, 1);
  assert.equal(jobTransactionOpen(), false);
  assert.doesNotThrow(() => assertNoJobTransaction("vision"));
  assert.equal(isStaged(staged(async () => {})), true);
  assert.equal(isStaged(async () => {}), false);
});

const PURPOSE: Purpose<{ ok: boolean }> = {
  name: "probe",
  systemPrompt: "Answer ok.",
  schema: { safeParse: (v: unknown) => ({ success: true as const, data: v as { ok: boolean } }) },
};

test("CR2-P9: the Gateway refuses a call while a job transaction is open, before it reserves or sends anything", async () => {
  const calls = { reserve: 0, generate: 0 };
  let open = true;
  const gateway = createGateway({
    text: { kind: "live", generate: async () => { calls.generate++; return { output: { ok: true }, tokens: 5 }; } },
    purposes: { probe: PURPOSE },
    budget: { reserve: async () => { calls.reserve++; return true; }, adjust: async () => {} },
    dailyTokenBudget: 1000,
    record: async () => {},
    clockMs: () => 0,
    transactionOpen: () => open,
  });
  const ctx = { workspaceId: WS, clockOffsetDays: 0 };
  await assert.rejects(gateway.run("probe", { sources: [] }, ctx), InsideJobTransaction);
  assert.deepEqual(calls, { reserve: 0, generate: 0 });
  open = false;
  assert.deepEqual(await gateway.run("probe", { sources: [] }, ctx), { ok: true });
  assert.deepEqual(calls, { reserve: 1, generate: 1 });
});

test("CR2-R36.2: enqueue stores the queue's priority or the one given, and refuses one out of range", async () => {
  const params: unknown[][] = [];
  const client = { query: async (_sql: string, p: unknown[] = []) => { params.push(p); return { rows: [{ id: "j" }] }; } };
  await enqueue(client, { workspaceId: WS, queue: CAPTURE_QUEUE }, "a");
  await enqueue(client, { workspaceId: WS, queue: "anything_else" }, "b");
  await enqueue(client, { workspaceId: WS, queue: CAPTURE_QUEUE, priority: 0 }, "c");
  assert.deepEqual(params.map((p) => p[5]), [PRIORITY.interactive, PRIORITY.scheduled, 0]);
  await assert.rejects(enqueue(client, { workspaceId: WS, queue: "q", priority: 1001 }, "d"), /priority/);
  await assert.rejects(enqueue(client, { workspaceId: WS, queue: "q", priority: 1.5 }, "e"), /priority/);
  assert.equal(params.length, 3, "a refused priority writes nothing");
});

test("CR2-R36.2: every queue named in QUEUE_PRIORITY is a real queue, and a person waiting comes before housekeeping", () => {
  const real = new Set<string>([
    CAPTURE_QUEUE, VOICE_QUEUE, QUEUES.extract, QUEUES.resolve, QUEUES.basis, REVIVAL_QUEUE, DEMO_CLEANUP_QUEUE,
    MORNING_BRIEF_CHECK_QUEUE, MORNING_BRIEF_SEND_QUEUE, CARD_PHOTO_PURGE_QUEUE, LEDGER_CHECKPOINT_QUEUE, RETENTION_QUEUE,
  ]);
  for (const q of Object.keys(QUEUE_PRIORITY)) assert.ok(real.has(q), `${q} is a queue constant`);
  assert.ok(priorityFor(CAPTURE_QUEUE) < priorityFor(QUEUES.extract));
  assert.ok(priorityFor(QUEUES.extract) < priorityFor(REVIVAL_QUEUE));
  assert.ok(priorityFor(REVIVAL_QUEUE) < priorityFor(RETENTION_QUEUE));
  assert.equal(priorityFor(LEDGER_CHECKPOINT_QUEUE), PRIORITY.scheduled);
});

test("callHandler runs either kind of handler on one client; inlineJobScope remembers steps by name", async () => {
  const client = { query: async () => ({ rows: [] }) };
  const seen: string[] = [];
  await callHandler(async () => void seen.push("classic"), job(), client);
  const steps = new Map<string, unknown>();
  let calls = 0;
  const h = staged(async (_j, scope) => {
    const a = await scope.step("a", async () => ++calls);
    const b = await scope.once("b", async () => ++calls);
    seen.push(`staged:${a}:${b}:${await scope.tx(async (tx) => (tx === client ? "same" : "other"))}`);
  });
  await callHandler(h, job(), client, steps);
  await callHandler(h, job(), client, steps);
  assert.deepEqual(seen, ["classic", "staged:1:2:same", "staged:1:2:same"]);
  assert.equal(calls, 2, "a second run with the same steps runs neither again");
  await assert.rejects(callHandler(undefined, job(), client), /no handler/);
});
