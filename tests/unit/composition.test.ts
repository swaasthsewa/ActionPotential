// Composition root with simulators and fakes. AC-R28.1a, AC-R28.2b, AC-R32.6.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose, s3Factory, type CompositionOptions } from "../../src/composition.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import { QUEUES, type PipelineDeps } from "../../src/modules/extract/pipeline/index.ts";
import { DEMO_CLEANUP_QUEUE, MORNING_BRIEF_CHECK_QUEUE, MORNING_BRIEF_SEND_QUEUE, REVIVAL_QUEUE, morningBriefCheck, schedulerJobSchedules } from "../../src/modules/scheduler-jobs/index.ts";
import { CARD_PHOTO_PURGE_QUEUE } from "../../src/modules/capture/photo-purge.ts";
import { LEDGER_CHECKPOINT_QUEUE } from "../../src/modules/consent/checkpoint/index.ts";
import { callHandler, isStaged } from "../../src/platform/jobs/index.ts";
import { RETENTION_QUEUE, dailyRetention } from "../../src/platform/jobs/retention.ts";
import { SCHEDULES } from "../../src/main-scheduler.ts";

const base = {
  NODE_ENV: "production",
  APP_BASE_URL: "https://app.example.com",
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  AUTH_SECRET: "a".repeat(32),
  CONSENT_MASTER_KEY: "b".repeat(32),
  SANDBOX_MODE: "false",
  AWS_REGION: "ap-south-1",
  S3_BUCKET: "ap-private",
};
const creds = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret-not-real" };

function opts(env: Record<string, string>, extra: Partial<CompositionOptions> = {}): CompositionOptions {
  return {
    config: parseEnv({ ...base, ...env }),
    s3Credentials: creds,
    // The handlers are only registered here, never run, so the dependencies can be empty shells.
    pipeline: {} as PipelineDeps,
    revival: { store: {} as never, gateway: {} as never },
    demoCleanup: { store: { listExpired: async () => [], delete: async () => {} }, now: () => new Date("2026-12-01T00:00:00Z") },
    ...extra,
  };
}

test("production with a bucket gets the S3 adapter from selectPorts", () => {
  const c = compose(opts({}));
  assert.equal(c.ports.storage.kind, "s3");
});

test("production without bucket, region or credentials refuses to start instead of using the simulator", () => {
  assert.throws(() => compose(opts({ S3_BUCKET: "" })), /refusing to start with simulated storage/);
  assert.throws(() => compose(opts({ AWS_REGION: "" })), /refusing to start/);
  assert.throws(() => compose(opts({}, { s3Credentials: undefined })), /refusing to start/);
});

test("outside production, or without bucket, region or credentials, storage stays the simulator", () => {
  assert.equal(compose(opts({ NODE_ENV: "development" })).ports.storage.kind, "simulator");
  assert.equal(compose(opts({ NODE_ENV: "development", S3_BUCKET: "" })).ports.storage.kind, "simulator");
  assert.equal(compose(opts({ NODE_ENV: "development", AWS_REGION: "" })).ports.storage.kind, "simulator");
  assert.equal(compose(opts({ NODE_ENV: "development" }, { s3Credentials: undefined })).ports.storage.kind, "simulator");
  assert.equal(s3Factory(opts({}, { s3Credentials: undefined })), undefined);
});

test("an ECS credentials URI is enough to build the adapter, and nothing is fetched until it is used", () => {
  const fetched: string[] = [];
  const c = compose(opts({}, { s3Credentials: undefined, ecsCredentialsUri: "/v2/credentials/abc", s3: { fetch: async (u) => (fetched.push(u), new Response("", { status: 500 })) } }));
  assert.equal(c.ports.storage.kind, "s3");
  assert.deepEqual(fetched, []);
});

test("ec2Credentials alone builds the adapter without any network call", () => {
  const c = compose(opts({}, { s3Credentials: undefined, ec2Credentials: true, s3: { fetch: async () => { throw new Error("no fetch at build time"); } } }));
  assert.equal(c.ports.storage.kind, "s3");
});

test("the pipeline and scheduler handlers are registered once per queue, with the schedules", () => {
  const c = compose(opts({}));
  assert.deepEqual(
    Object.keys(c.handlers).sort(),
    [CARD_PHOTO_PURGE_QUEUE, DEMO_CLEANUP_QUEUE, LEDGER_CHECKPOINT_QUEUE, MORNING_BRIEF_CHECK_QUEUE, MORNING_BRIEF_SEND_QUEUE, QUEUES.basis, QUEUES.extract, QUEUES.resolve, REVIVAL_QUEUE, RETENTION_QUEUE].sort(),
  );
  // CR-02 W3-L1: a handler is a function (one transaction) or a staged handler (no transaction around its AI or network calls).
  for (const h of Object.values(c.handlers)) assert.ok(typeof h === "function" || isStaged(h));
  // CR-02 W2-D4 and W3-L8: the Scheduler's schedules (src/main-scheduler.ts), each with its handler in the Worker.
  assert.deepEqual(c.schedules, [...schedulerJobSchedules, morningBriefCheck, dailyRetention]);
  assert.equal(c.schedules, SCHEDULES);
  for (const s of c.schedules) assert.ok(c.handlers[s.queue], s.queue);
});

test("a registered demo cleanup handler runs against the injected store", async () => {
  const deleted: string[] = [];
  const c = compose(opts({}, { demoCleanup: { store: { listExpired: async () => ["w-old"], delete: async (id) => void deleted.push(id) }, now: () => new Date("2026-12-01T00:00:00Z") } }));
  await callHandler(c.handlers[DEMO_CLEANUP_QUEUE], { workspaceId: "11111111-1111-4111-8111-111111111111" } as never, {} as never);
  assert.deepEqual(deleted, ["w-old"]);
});
