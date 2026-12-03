// Entry job dependencies with fakes: start-up succeeds, the missing gateway fails only the queues that need it, per job (task 8.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildJobDeps, createPgImportSources, createPgRevivalStore, createUnavailableGateway, GatewayUnavailableError } from "../../src/job-deps.ts";
import { compose } from "../../src/composition.ts";
import { runProcesses } from "../../src/processes.ts";
import { runSchedulerProcess } from "../../src/main-scheduler.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import { QUEUES } from "../../src/modules/extract/pipeline/index.ts";
import { DEMO_CLEANUP_QUEUE, LEDGER_CHECKPOINT_QUEUE, REVIVAL_QUEUE } from "../../src/modules/scheduler-jobs/index.ts";
import { runJob, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import type { StoragePort } from "../../src/platform/ports/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const IMP = "33333333-3333-4333-8333-333333333333";
const OPP = "44444444-4444-4444-8444-444444444444";
const PERSON = "55555555-5555-4555-8555-555555555555";

const config = parseEnv({ NODE_ENV: "development", APP_BASE_URL: "http://localhost:3000", DATABASE_URL: "postgres://u:p@localhost:5432/db", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32), SANDBOX_MODE: "true" });

/** Plain SQL fake: answers by statement text and records every statement. */
function fakeClient(answer: (sql: string, params: unknown[]) => Record<string, unknown>[] = () => []) {
  // Outcome statements end in RETURNING: an empty answer would read as a lost lease.
  const inner = answer;
  answer = (s, p) => {
    const r = inner(s, p);
    return r.length === 0 && s.includes("RETURNING") ? [{ id: "j1" }] : r;
  };
  const sql: string[] = [];
  return {
    sql,
    client: {
      query: async (s: string, params: unknown[] = []) => {
        sql.push(s);
        return { rows: answer(s, params), rowCount: 1 };
      },
    },
  };
}

function composed(client: ReturnType<typeof fakeClient>["client"]) {
  return compose({
    config,
    ...buildJobDeps({ client, storage: () => undefined }),
    demoCleanup: { store: { listExpired: async () => [], delete: async () => {} }, now: () => new Date("2026-12-01T00:00:00Z") },
  });
}

const job = (queue: string, payload: Record<string, unknown> = {}): ClaimedJob => ({ id: "j1", workspaceId: WS, queue, payload, idempotencyKey: "k", attempts: 1, leaseToken: "t" });

test("start-up composes every queue without a live gateway", () => {
  const c = composed(fakeClient().client);
  for (const q of [QUEUES.extract, QUEUES.resolve, QUEUES.basis, REVIVAL_QUEUE, DEMO_CLEANUP_QUEUE]) assert.ok(c.handlers[q], q);
  assert.equal(typeof c.handlers[LEDGER_CHECKPOINT_QUEUE], "function");
  // Daily revival, hourly demo cleanup, the daily card photo purge (CR1-R34.4), the hourly ledger checkpoint (AC-R32.7), the
  // 15-minute morning brief check (CR2-R21.3) and the daily retention job (CR2-R42.1).
  assert.equal(c.schedules.length, 6);
});

test("the stand-in gateway fails each run with a retryable error that is not a GatewayError", async () => {
  await assert.rejects(createUnavailableGateway().run("chat_extract", { sources: [] }, { workspaceId: WS, clockOffsetDays: 0 }), GatewayUnavailableError);
});

test("the extract queue fails its job for the missing gateway and writes nothing", async () => {
  const f = fakeClient((s) => {
    if (s.startsWith("SELECT steps FROM jobs")) return [{ steps: null }];
    if (s.includes("FROM imports")) return [{ source: "whatsapp" }];
    if (s.includes("FROM source_items")) return [{ id: "66666666-6666-4666-8666-666666666666", text: "hello", raw_ref: null }];
    if (s.includes("RETURNING")) return [{ id: "j1" }];
    return [];
  });
  const errors: string[] = [];
  const c = composed(f.client);
  const r = await runJob(f.client, job(QUEUES.extract, { importId: IMP }), { handlers: c.handlers, now: () => new Date("2026-12-01T00:00:00Z"), onError: (_j, e) => errors.push((e as Error).message) });
  assert.equal(r, "retry");
  assert.ok(errors.some((m) => /AI gateway is not configured/.test(m)), errors.join("|"));
  // CR-02 W3-L1: the AI step failed with no transaction open, so there is nothing to roll back: no fact, no step, no next job.
  assert.ok(!f.sql.some((s) => /INSERT INTO facts|UPDATE jobs SET steps|INSERT INTO jobs/.test(s)), f.sql.join("|"));
});

test("the demo cleanup job still succeeds", async () => {
  const f = fakeClient();
  const c = composed(f.client);
  const errors: string[] = [];
  assert.equal(await runJob(f.client, job(DEMO_CLEANUP_QUEUE), { handlers: c.handlers, now: () => new Date("2026-12-01T00:00:00Z"), onError: (_j, e) => errors.push(String(e)) }), "done");
  assert.deepEqual(errors, []);
});

test("the revival job skips every opportunity while the clear no is unknown, so the gateway is never asked", async () => {
  const f = fakeClient((s) => {
    if (s.includes("FROM workspaces")) return [{ clock_offset_days: 0, stall_window_days: 14 }];
    if (s.includes("FROM opportunities o")) return [{ id: OPP, person_id: PERSON, stage: "quoted", value_minor: 500000, last_activity_at: null, messages: 3, meetings: 0, last_at: new Date("2026-01-01T00:00:00Z"), last_dir: "outbound" }];
    if (s.includes("FROM interactions")) return [{ person_id: PERSON, id: "77777777-7777-4777-8777-777777777777", summary: "Quote sent" }];
    return [{ id: "j1" }];
  });
  const errors: string[] = [];
  const c = composed(f.client);
  await runJob(f.client, job(REVIVAL_QUEUE), { handlers: c.handlers, now: () => new Date("2026-12-01T00:00:00Z"), onError: (_j, e) => errors.push((e as Error).message) });
  assert.deepEqual(errors, []);
});

test("the revival store maps rows to opportunities and skips ones with no activity", async () => {
  const f = fakeClient((s) => {
    if (s.includes("FROM opportunities o"))
      return [
        { id: OPP, person_id: PERSON, stage: "quoted", value_minor: 250000, last_activity_at: null, messages: "4", meetings: "1", last_at: "2026-01-02T00:00:00.000Z", last_dir: "inbound" },
        { id: "88888888-8888-4888-8888-888888888888", person_id: PERSON, stage: "new", value_minor: null, last_activity_at: null, messages: 0, meetings: 0, last_at: null, last_dir: null },
      ];
    if (s.includes("FROM interactions")) return [{ person_id: PERSON, id: "77777777-7777-4777-8777-777777777777", summary: "Asked for a discount" }];
    return [];
  });
  const list = await createPgRevivalStore(f.client).listOpen(WS);
  assert.equal(list.length, 1);
  assert.deepEqual({ ...list[0], recent: undefined }, { id: OPP, personId: PERSON, status: "open", stage: "quoted", lastInteractionAt: "2026-01-02T00:00:00.000Z", lastMessageFrom: "them", lastMessageClearNo: true, messageCount: 4, meetingCount: 1, valueQuoted: 2500, recent: undefined });
  assert.deepEqual(list[0].recent, [{ id: "77777777777747778777777777777777", text: "Asked for a discount" }]);
});

test("the revival store reads recent interactions for all people in one query, and fails closed on the unknown clear no", async () => {
  const P2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const f = fakeClient((s) => {
    if (s.includes("FROM opportunities o"))
      return [OPP, "88888888-8888-4888-8888-888888888888", "99999999-9999-4999-8999-999999999999"].map((id, i) => ({ id, person_id: i === 0 ? PERSON : P2, stage: "quoted", value_minor: null, last_activity_at: null, messages: 1, meetings: 0, last_at: "2026-01-02T00:00:00.000Z", last_dir: "inbound" }));
    if (s.includes("FROM interactions")) return [{ person_id: PERSON, id: "77777777-7777-4777-8777-777777777777", summary: "a" }, { person_id: P2, id: "66666666-6666-4666-8666-666666666666", summary: "b" }];
    return [];
  });
  const list = await createPgRevivalStore(f.client).listOpen(WS);
  assert.equal(list.length, 3);
  assert.equal(f.sql.filter((q) => q.includes("row_number()")).length, 1, "one interactions query, not one per opportunity");
  assert.equal(list[0].recent[0].text, "a");
  assert.equal(list[2].recent[0].text, "b");
  assert.ok(list.every((o) => o.lastMessageClearNo === true));
});

test("import sources pick the purpose, read text, and fall back to the storage port for a raw_ref", async () => {
  const f = fakeClient((s) => {
    if (s.includes("FROM imports")) return [{ source: "mbox" }];
    if (s.includes("FROM source_items"))
      return [
        { id: "66666666-6666-4666-8666-666666666666", text: "inline", raw_ref: null },
        { id: "99999999-9999-4999-8999-999999999999", text: null, raw_ref: "ws/key" },
        { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", text: "  ", raw_ref: null },
      ];
    return [];
  });
  const storage = { get: async (k: string) => (k === "ws/key" ? new TextEncoder().encode("from storage") : null) } as unknown as StoragePort;
  const out = await createPgImportSources(f.client, () => storage).load(WS, IMP);
  assert.equal(out.purpose, "email_extract");
  assert.deepEqual(out.sources.map((x) => x.text), ["inline", "from storage"]);
  const unknown = fakeClient((s) => (s.includes("FROM imports") ? [{ source: "fax" }] : []));
  await assert.rejects(createPgImportSources(unknown.client, () => storage).load(WS, IMP), /no AI purpose/);
  const missing = fakeClient();
  await assert.rejects(createPgImportSources(missing.client, () => storage).load(WS, IMP), /import not found/);
});

test("both processes start: the Worker with the composed handlers, the Scheduler with their schedules and the listed workspace ids", async () => {
  const f = fakeClient((s) => (s.includes("claim_job") ? [] : [{ id: "x" }]));
  const c = composed(f.client);
  const worker = new AbortController();
  await runProcesses({
    composition: c,
    client: f.client,
    now: () => new Date("2026-12-01T00:00:00Z"),
    sleep: async () => worker.abort(),
    signal: worker.signal,
    onError: (what, e) => assert.fail(`${what}: ${String(e)}`),
  });
  assert.ok(f.sql.some((s) => s.includes("claim_job")));
  assert.equal(f.sql.filter((s) => s.includes("INSERT INTO jobs")).length, 0, "the Worker enqueues no schedule");
  const scheduler = new AbortController();
  const seen: string[][] = [];
  await runSchedulerProcess({
    client: f.client,
    schedules: c.schedules,
    listWorkspaceIds: async () => { seen.push([WS]); return [WS]; },
    now: () => new Date("2026-12-01T00:00:00Z"),
    sleep: async () => scheduler.abort(),
    signal: scheduler.signal,
    onError: (what, e) => assert.fail(`${what}: ${String(e)}`),
  });
  assert.ok(seen.length >= 1);
  const enq = f.sql.filter((s) => s.includes("INSERT INTO jobs")).length;
  assert.equal(enq, 6, "one enqueue per schedule for the listed workspace (revival, demo cleanup, card photo purge, ledger checkpoint, morning brief check, retention)");
});
