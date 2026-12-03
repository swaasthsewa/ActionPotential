// CR-02 W3-L1 and W3-L2 (CR2-R36.1, CR2-P9, CR2-R36.2): Postgres tests for staged jobs and job priority.
// - CR2-P9: while a staged job's AI call runs, no database transaction is open, measured two ways: an instrumented pool that
//   counts BEGIN without COMMIT or ROLLBACK, and pg_stat_activity for this test's own connections.
// - The budget is reserved and corrected in transactions of their own, which commit at once: a job that crashes after the AI
//   call keeps the tokens counted.
// - A retry is idempotent: a finished step is not run again (the AI is called once per job), and a `once` write happens once.
// - The Gateway's guard refuses an AI call from inside a job transaction, before anything is reserved or sent.
// - claim_job hands out the most urgent priority first; enqueue() stores each queue's priority; steps are cleared at the end.
// SKIPPED unless AP_TEST_DATABASE_URL is set (migrations to 0045 applied, a role that may SET ROLE ap_app).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import {
  InsideJobTransaction, PRIORITY, enqueue, jobTransactionOpen, runJob, staged, type ClaimedJob, type JobHandler, type RunDeps,
} from "../../src/platform/jobs/index.ts";
import { createGateway, type Gateway, type Purpose } from "../../src/platform/ai-gateway/index.ts";
import { createSqlBudgetStore } from "../../src/platform/ai-gateway/budget-store.ts";
import type { AiTextPort } from "../../src/platform/ports/index.ts";
import { DB_URL, asRole, claimMine, claimMineEventually, newWorkspace, openPool, skip, type Conn, type Pool, type Row } from "./pg-helpers.ts";

const LONG_AGO = new Date("2000-01-01T00:00:00Z");
const TOKENS_PER_CALL = 50;

interface Instrumented {
  pool: Pool;
  appName: string;
  /** Connections of this pool inside BEGIN without COMMIT or ROLLBACK yet. */
  open(): number;
}

/** An ap_app pool with its own application_name whose connections count the transactions they open. */
async function instrumentedPool(): Promise<Instrumented> {
  const appName = `zl-p9-${randomUUID().slice(0, 8)}`;
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: Record<string, unknown>) => Pool } };
  const raw = new pg.default.Pool({ connectionString: DB_URL, max: 6, options: "-c role=ap_app", application_name: appName });
  let open = 0;
  const pool: Pool = {
    async connect(): Promise<Conn> {
      const c = await raw.connect();
      let inTx = false;
      return {
        async query(sql: string, params?: unknown[]) {
          if (/^\s*BEGIN\b/i.test(sql) && !inTx) {
            inTx = true;
            open++;
          }
          try {
            return await c.query(sql, params);
          } finally {
            if (/^\s*(COMMIT|ROLLBACK)\b/i.test(sql) && inTx) {
              inTx = false;
              open--;
            }
          }
        },
        release() {
          if (inTx) {
            inTx = false;
            open--;
          }
          c.release();
        },
      };
    },
    query: (sql, params) => raw.query(sql, params),
    end: () => raw.end(),
  };
  return { pool, appName, open: () => open };
}

/** The worker's client shape (src/main-worker.ts): claim() on the autocommitting pool, scoped work in one transaction each. */
function workerClient(pool: Pool): TxClient {
  const tx = createPgTx(pool as unknown as PgPool);
  return { query: (sql, params) => pool.query(sql, params), scoped: tx.client.scoped };
}

interface Probe {
  calls: number;
  /** For each call: open transactions on the instrumented pool, and this pool's sessions inside a transaction per Postgres. */
  seen: { open: number; pgOpen: number }[];
}

/** A text port that records, at the moment of the call, how many transactions are open. */
function probingPort(inst: Instrumented, admin: Pool, probe: Probe): AiTextPort {
  return {
    kind: "live",
    model: "probe-model",
    async generate() {
      probe.calls++;
      const pgOpen = Number(
        (await admin.query("SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = $1 AND xact_start IS NOT NULL", [inst.appName])).rows[0].n,
      );
      probe.seen.push({ open: inst.open(), pgOpen });
      return { output: { summary: "asked for 40 units" }, tokens: TOKENS_PER_CALL, inputTokens: 30, outputTokens: 20 };
    },
  };
}

const PURPOSE: Purpose<{ summary: string }> = {
  name: "p9_probe",
  systemPrompt: "Summarise the source in a few words.",
  schema: {
    safeParse: (v: unknown) =>
      v && typeof v === "object" && typeof (v as { summary?: unknown }).summary === "string"
        ? { success: true as const, data: v as { summary: string } }
        : { success: false as const, error: "bad" },
  },
  maxInputTokens: 1000,
  maxOutputTokens: 100,
};

function gatewayFor(client: TxClient, port: AiTextPort, guard: boolean): Gateway {
  return createGateway({
    text: port,
    purposes: { [PURPOSE.name]: PURPOSE },
    budget: createSqlBudgetStore(client),
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
    ...(guard ? { transactionOpen: jobTransactionOpen } : {}),
  });
}

const SOURCE = { sources: [{ id: "s1", text: "Please send 40 units by Friday." }] };

async function enqueueMine(client: TxClient, ws: string, queue: string, key: string, priority?: number, runAfter: Date = LONG_AGO): Promise<string> {
  return withWorkspace(client, ws, async (tx) => {
    await enqueue(tx, { workspaceId: ws, queue, runAfter, ...(priority === undefined ? {} : { priority }) }, key);
    return String(((await tx.query("SELECT id FROM jobs WHERE workspace_id = $1::uuid AND queue = $2 AND idempotency_key = $3", [ws, queue, key])) as { rows: Row[] }).rows[0].id);
  });
}

const jobRow = (pool: Pool, ws: string, id: string): Promise<Row> =>
  asRole(pool, "ap_app", ws, async (q) => (await q("SELECT status, attempts, steps, priority, last_error FROM jobs WHERE id = $1::uuid", [id])).rows[0]);

const usageTokens = (pool: Pool, ws: string): Promise<number> =>
  asRole(pool, "ap_app", ws, async (q) => Number((await q("SELECT coalesce(sum(tokens), 0) AS n FROM ai_usage WHERE workspace_id = $1::uuid", [ws])).rows[0].n));

const savedRows = (pool: Pool, ws: string, jobId: string): Promise<number> =>
  asRole(pool, "ap_app", ws, async (q) => Number((await q("SELECT count(*) AS n FROM audit_log WHERE workspace_id = $1::uuid AND action = 'test.p9_save' AND entity_id = $2", [ws, jobId])).rows[0].n));

/** Runs the job, then claims it again and runs it until it settles; returns every result. */
async function runToEnd(client: TxClient, first: ClaimedJob, deps: RunDeps): Promise<string[]> {
  const results: string[] = [];
  let job: ClaimedJob | null = first;
  for (let i = 0; job && i < 5; i++) {
    const r = await runJob(client, job, deps);
    results.push(r);
    if (r !== "retry") break;
    const id: string = job.id;
    job = await claimMineEventually(client, (j) => j.id === id);
  }
  return results;
}

test("CR2-P9: a staged job's AI call runs with no transaction open; a crash after the call keeps the tokens and a retry calls the AI once and writes once", { skip }, async () => {
  const inst = await instrumentedPool();
  const admin = await openPool();
  try {
    const client = workerClient(inst.pool);
    const ws = await newWorkspace(inst.pool, "p9 staged");
    const probe: Probe = { calls: 0, seen: [] };
    const gateway = gatewayFor(client, probingPort(inst, admin, probe), true);
    const queue = `p9_staged_${randomUUID().slice(0, 8)}`;
    // Attempt 1 of job "after_ai" fails after the AI step; attempt 1 of job "after_save" fails after the write.
    const crash = new Map<string, "after_ai" | "after_save">();
    const handler: JobHandler = staged(async (job, scope) => {
      const name = await scope.tx(async (tx) => String(((await tx.query("SELECT name FROM workspaces WHERE id = $1::uuid", [job.workspaceId])) as { rows: Row[] }).rows[0].name));
      assert.equal(name, "p9 staged");
      const out = await scope.step("summary", () => gateway.run<{ summary: string }>(PURPOSE.name, SOURCE, { workspaceId: job.workspaceId, clockOffsetDays: 0 }));
      assert.equal(out.summary, "asked for 40 units");
      if (job.attempts === 1 && crash.get(job.id) === "after_ai") throw new Error("worker stopped after the AI call");
      await scope.once("save", (tx) =>
        tx.query("INSERT INTO audit_log (workspace_id, actor, action, entity, entity_id, after) VALUES ($1::uuid, 'system:test', 'test.p9_save', 'job', $2, $3::jsonb)", [
          job.workspaceId, job.id, JSON.stringify({ words: out.summary.split(" ").length }),
        ]),
      );
      if (job.attempts === 1 && crash.get(job.id) === "after_save") throw new Error("worker stopped after the write");
    });
    const deps: RunDeps = { handlers: { [queue]: handler }, now: () => LONG_AGO };

    const a = await enqueueMine(client, ws, queue, "after_ai");
    const b = await enqueueMine(client, ws, queue, "after_save");
    crash.set(a, "after_ai");
    crash.set(b, "after_save");

    const jobA = await claimMineEventually(client, (j) => j.id === a);
    assert.equal(await runJob(client, jobA, deps), "retry");
    // The reservation and its correction committed on their own: the crash rolled nothing back.
    assert.equal(await usageTokens(inst.pool, ws), TOKENS_PER_CALL, "the tokens of the call stay counted after the crash");
    const stored = (await jobRow(inst.pool, ws, a)).steps as Record<string, { v: { summary: string } }>;
    assert.deepEqual(stored.summary.v, { summary: "asked for 40 units" }, "the finished step is kept on the job row");
    assert.deepEqual(await runToEnd(client, await claimMineEventually(client, (j) => j.id === a), deps), ["done"]);

    const jobB = await claimMineEventually(client, (j) => j.id === b);
    assert.deepEqual(await runToEnd(client, jobB, deps), ["retry", "done"]);

    assert.equal(probe.calls, 2, "one AI call per job, although each job ran twice");
    assert.equal(await usageTokens(inst.pool, ws), 2 * TOKENS_PER_CALL, "each call counted once");
    assert.equal(await savedRows(inst.pool, ws, a), 1);
    assert.equal(await savedRows(inst.pool, ws, b), 1, "the write that committed before the crash is not repeated");
    for (const s of probe.seen) {
      assert.equal(s.open, 0, "no transaction of the worker's pool is open during the AI call");
      assert.equal(s.pgOpen, 0, "Postgres sees no session of the worker's pool inside a transaction during the AI call");
    }
    for (const id of [a, b]) {
      const row = await jobRow(inst.pool, ws, id);
      assert.equal(row.status, "done");
      assert.equal(row.steps, null, "a finished job keeps no step results");
    }
  } finally {
    await inst.pool.end();
    await admin.end();
  }
});

test("CR2-P9: the probe sees an open transaction when a classic handler calls the AI, and the Gateway's guard refuses that call", { skip }, async () => {
  const inst = await instrumentedPool();
  const admin = await openPool();
  try {
    const client = workerClient(inst.pool);
    const ws = await newWorkspace(inst.pool, "p9 classic");
    const ctx = { workspaceId: ws, clockOffsetDays: 0 };
    const queue = `p9_classic_${randomUUID().slice(0, 8)}`;

    // Without the guard the call goes through inside the handler's transaction: the measurement is not vacuous.
    const unguarded: Probe = { calls: 0, seen: [] };
    const open = gatewayFor(client, probingPort(inst, admin, unguarded), false);
    const id1 = await enqueueMine(client, ws, queue, "unguarded");
    const r1 = await runJob(client, await claimMineEventually(client, (j) => j.id === id1), {
      handlers: { [queue]: async () => void (await open.run(PURPOSE.name, SOURCE, ctx)) },
      now: () => LONG_AGO,
    });
    assert.equal(r1, "done");
    assert.equal(unguarded.calls, 1);
    assert.ok(unguarded.seen[0].open >= 1 && unguarded.seen[0].pgOpen >= 1, `the classic handler's transaction is seen (${JSON.stringify(unguarded.seen[0])})`);
    const tokensBefore = await usageTokens(inst.pool, ws);

    // With the guard, the same handler is refused before anything is reserved or sent.
    const guarded: Probe = { calls: 0, seen: [] };
    const gw = gatewayFor(client, probingPort(inst, admin, guarded), true);
    const errors: unknown[] = [];
    const id2 = await enqueueMine(client, ws, queue, "guarded");
    const r2 = await runJob(client, await claimMineEventually(client, (j) => j.id === id2), {
      handlers: { [queue]: async () => void (await gw.run(PURPOSE.name, SOURCE, ctx)) },
      now: () => LONG_AGO,
      maxAttempts: 1,
      onError: (_j, e) => void errors.push(e),
    });
    assert.equal(r2, "failed");
    assert.ok(errors[0] instanceof InsideJobTransaction);
    assert.equal(guarded.calls, 0, "the provider was not called");
    assert.equal(await usageTokens(inst.pool, ws), tokensBefore, "nothing was reserved");

    // A staged handler that calls the AI inside scope.tx is refused the same way; a step inside scope.tx is refused too.
    const id3 = await enqueueMine(client, ws, queue, "staged-in-tx");
    const refusals: unknown[] = [];
    const r3 = await runJob(client, await claimMineEventually(client, (j) => j.id === id3), {
      handlers: {
        [queue]: staged(async (_job, scope) => {
          await scope.tx(async () => {
            await assert.rejects(scope.step("inner", async () => 1), InsideJobTransaction);
            await assert.rejects(scope.once("inner", async () => 1), InsideJobTransaction);
          });
          await scope.tx(() => gw.run(PURPOSE.name, SOURCE, ctx));
        }),
      },
      now: () => LONG_AGO,
      maxAttempts: 1,
      onError: (_j, e) => void refusals.push(e),
    });
    assert.equal(r3, "failed");
    assert.ok(refusals[0] instanceof InsideJobTransaction);
    assert.equal(guarded.calls, 0);
  } finally {
    await inst.pool.end();
    await admin.end();
  }
});

test("a step result changed by another worker's lease is not written: the step throws and the job is left unsettled", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool, "lease lost");
    const queue = `p9_lease_${randomUUID().slice(0, 8)}`;
    const id = await enqueueMine(client, ws, queue, "k");
    const job = await claimMineEventually(client, (j) => j.id === id);
    const errors: unknown[] = [];
    const r = await runJob(client, job, {
      handlers: {
        [queue]: staged(async (j, scope) => {
          // Another worker takes the job over (a new lease token) while the step runs.
          await scope.step("slow", async () => {
            await asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET lease_token = gen_random_uuid() WHERE id = $1::uuid", [j.id]));
            return "answer";
          });
        }),
      },
      now: () => LONG_AGO,
      onError: (_j, e) => void errors.push(e),
    });
    assert.equal(r, "unsettled");
    assert.equal((errors[0] as Error).name, "JobLeaseLost");
    const row = await jobRow(pool, ws, id);
    assert.equal(row.status, "running");
    assert.equal(row.steps, null, "the old owner wrote no step");
    await asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET status = 'done' WHERE id = $1::uuid", [id]));
  } finally {
    await pool.end();
  }
});

test("CR2-R36.2: claim_job hands out the most urgent priority first, and enqueue() stores each queue's priority", { skip }, async () => {
  const pool = await openPool("ap_app");
  try {
    const client = workerClient(pool);
    const ws = await newWorkspace(pool, "priority");
    const queue = `prio_${randomUUID().slice(0, 8)}`;
    // A queue with no priority of its own gets the default (never due, so no claim meets it).
    const plain = await enqueueMine(client, ws, queue, "plain", undefined, new Date("2100-01-01T00:00:00Z"));
    assert.equal((await jobRow(pool, ws, plain)).priority, PRIORITY.scheduled, "a queue without its own priority gets the default");
    // The claim order is checked inside one transaction that is rolled back. The three jobs are enqueued never due and become
    // due only inside it, so no other test file's claim can take or hold them while this runs, and every foreign job claimed
    // here is released by the rollback. They use priorities 0 to 2, ahead of the thousands of due jobs other files leave at
    // the default priority in a full run.
    const notDue = new Date("2100-01-01T00:00:00Z");
    const low = await enqueueMine(client, ws, queue, "low", 2, notDue);
    const high = await enqueueMine(client, ws, queue, "high", 0, notDue);
    const mid = await enqueueMine(client, ws, queue, "mid", 1, notDue);
    const order: string[] = [];
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.workspace_id', $1, true)", [ws]);
      await c.query("UPDATE jobs SET run_after = $3 WHERE workspace_id = $1::uuid AND queue = $2", [ws, queue, LONG_AGO]);
      for (let i = 0; i < 500 && order.length < 3; i++) {
        const row = (await c.query("SELECT id, queue FROM claim_job(5, 300)")).rows[0] as Row | undefined;
        if (!row) break;
        if (row.queue === queue) order.push(String(row.id));
      }
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
    assert.deepEqual(order, [high, mid, low], "the most urgent priority is claimed first");
    // Never due, so no other test file's claim meets them.
    const later = new Date("2100-01-01T00:00:00Z");
    const capture = await enqueueMine(client, ws, "capture_process", `prio-${randomUUID()}`, undefined, later);
    const purge = await enqueueMine(client, ws, "demo_cleanup", `prio-${randomUUID()}`, undefined, later);
    assert.equal((await jobRow(pool, ws, capture)).priority, PRIORITY.interactive);
    assert.equal((await jobRow(pool, ws, purge)).priority, PRIORITY.housekeeping);
    await assert.rejects(
      asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET priority = 1001 WHERE id = $1::uuid", [low])),
      (e: unknown) => (e as { code?: string }).code === "23514",
      "the priority stays within 0 to 1000",
    );
    await asRole(pool, "ap_app", ws, (q) => q("UPDATE jobs SET status = 'done' WHERE workspace_id = $1::uuid", [ws]));
  } finally {
    await pool.end();
  }
});
