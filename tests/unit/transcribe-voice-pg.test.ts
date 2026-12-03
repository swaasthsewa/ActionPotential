// CR-02 W3-E10 (CR2-R37.2, decision D8; CR2-P9; AC-R28.6b) on Postgres: the capture_voice job with the live Amazon Transcribe
// adapter against a stub of the AWS API, run by runJob as the Worker runs it. No transaction is open on the job's pool during
// any AWS call (counted on the pool and in pg_stat_activity); the recording's S3 key is passed as a URI, never read; the saved
// outcome drops the key and enqueues its storage_delete in the same transaction (migration 0048), whether Transcribe heard it,
// failed or refused; a recording still in Postgres is staged for the call and that copy is deleted, whatever the outcome.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPgTx, type PgPool } from "../../src/platform/tenancy/pg-tx.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { createTranscribeSpeech, type TranscribeOptions } from "../../src/platform/ai-live/transcribe.ts";
import { rawKey } from "../../src/platform/storage/raw-keys.ts";
import type { DirectUploads } from "../../src/platform/storage/direct-upload.ts";
import { validateSync } from "../../src/modules/capture/index.ts";
import { createPgCaptureStore, VOICE_QUEUE } from "../../src/modules/capture/pg-store.ts";
import { voiceHandlers } from "../../src/modules/capture/voice-pg-store.ts";
import { jobTransactionOpen, runJob } from "../../src/platform/jobs/index.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { DB_URL, asRole, claimMineEventually, newWorkspace, openPool, skip, type Conn, type Pool, type Row } from "./pg-helpers.ts";

const BUCKET = "ap-uploads-test";
const REGION = "ap-south-1";
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
// Assembled so the secret scanner does not read the fake keys as real ones.
const CREDS = { accessKeyId: ["AK", "IA", "EXAMPLE", "VOICEPG"].join(""), secretAccessKey: "x".repeat(40) };

interface Instrumented {
  pool: Pool;
  appName: string;
  open(): number;
}

/** An ap_app pool with its own application_name whose connections count the transactions they open (as jobs-staged-pg). */
async function instrumentedPool(): Promise<Instrumented> {
  const appName = `ze-voice-${randomUUID().slice(0, 8)}`;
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

/** The Worker's client shape: claim() on the autocommitting pool, scoped work in one transaction each. */
function workerClient(pool: Pool): TxClient {
  const tx = createPgTx(pool as unknown as PgPool);
  return { query: (sql, params) => pool.query(sql, params), scoped: tx.client.scoped };
}

type Status = "COMPLETED" | "FAILED";

/** A stub of the Transcribe API that records, at each call, how many transactions the job's pool holds open. */
function stubTranscribe(inst: Instrumented, admin: Pool, opts: { status?: Status; denied?: boolean } = {}) {
  const seen: { target: string; open: number; pgOpen: number; inJobTx: boolean }[] = [];
  const objects = new Map<string, Uint8Array>();
  const deleted: string[] = [];
  let media = "";
  let outKey = "";
  const fetch: NonNullable<TranscribeOptions["fetch"]> = async (_url, init) => {
    const target = (init?.headers?.["x-amz-target"] ?? "").replace("Transcribe.", "");
    const pgOpen = Number((await admin.query("SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = $1 AND xact_start IS NOT NULL", [inst.appName])).rows[0]?.n);
    seen.push({ target, open: inst.open(), pgOpen, inJobTx: jobTransactionOpen() });
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status });
    if (target === "StartTranscriptionJob") {
      if (opts.denied) return json(400, { __type: "AccessDeniedException" });
      media = String((body.Media as Record<string, unknown>).MediaFileUri);
      outKey = String(body.OutputKey);
      return json(200, { TranscriptionJob: { TranscriptionJobStatus: "QUEUED" } });
    }
    if (target === "GetTranscriptionJob") {
      const status = opts.status ?? "COMPLETED";
      if (status === "COMPLETED") objects.set(outKey, new TextEncoder().encode(JSON.stringify({ results: { transcripts: [{ transcript: "um they want forty projectors by Monday" }] } })));
      return json(200, { TranscriptionJob: { TranscriptionJobStatus: status, Media: { MediaFileUri: media }, LanguageCode: "en-IN" } });
    }
    return json(200, {});
  };
  const storage: TranscribeOptions["storage"] = {
    get: async (key) => objects.get(key) ?? null,
    delete: async (key) => {
      deleted.push(key);
      objects.delete(key);
    },
  };
  return { seen, deleted, fetch, storage, media: () => media };
}

function fakeUploads() {
  const staged: string[] = [];
  const discarded: string[] = [];
  const reads: string[] = [];
  const no = async () => {
    throw new Error("not used");
  };
  const uploads: DirectUploads = {
    origin: `https://${BUCKET}.s3.${REGION}.amazonaws.com`,
    ticket: no,
    received: no,
    open: no,
    read: async (_ws, _rule, key) => {
      reads.push(String(key));
      return { ok: true, bytes: WEBM };
    },
    uri: (ws, _rule, key) => (typeof key === "string" && key.startsWith(`raw/${ws}/voice_note/`) ? `s3://${BUCKET}/${key}` : null),
    stage: async (ws) => {
      const key = rawKey(ws, "voice_note", randomUUID());
      staged.push(key);
      return { ok: true, key };
    },
    discard: async (key) => void discarded.push(String(key)),
  };
  return { uploads, staged, discarded, reads };
}

async function liveText(): Promise<Gateway> {
  const text = { kind: "live" as const, model: "test-text", generate: async () => ({ output: { text: "They want forty projectors by Monday.", language: "en" }, tokens: 10 }) };
  return createGateway({
    text,
    purposes: { voice_transcribe: await loadPurpose("prompts", "voice_transcribe") },
    budget: { reserve: async () => true, adjust: async () => undefined },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => 0,
    transactionOpen: jobTransactionOpen,
  });
}

/** Stores one capture with a voice note (an S3 key, or bytes in Postgres) through the sync's own checks. */
async function syncVoice(client: TxClient, ws: string, member: string, event: string, audio: { key: string } | { bytes: Buffer }): Promise<string> {
  const v = validateSync(
    {
      clientCaptureId: randomUUID().replace(/-/g, ""),
      eventId: event,
      tag: "warm",
      agreement: "not_asked",
      note: "",
      capturedAt: new Date(systemNow().getTime() - 1000).toISOString(),
      image: PNG,
      ...("key" in audio ? { audioRef: { key: audio.key, sizeBytes: WEBM.length, firstBytes: WEBM } } : { audio: audio.bytes }),
    },
    systemNow().toISOString(),
  );
  assert.ok(v.ok);
  if (!v.ok) throw new Error("refused");
  const r = await createPgCaptureStore(client).upsert(ws, member, v.capture);
  if (!("id" in r)) throw new Error("not stored");
  return r.id;
}

async function setup(pool: Pool) {
  const ws = await newWorkspace(pool, "voice transcribe");
  return asRole(pool, "ap_app", ws, async (q) => ({
    ws,
    member: (await q("INSERT INTO members (workspace_id, user_id, role) VALUES ($1::uuid, gen_random_uuid(), 'staff') RETURNING id", [ws])).rows[0]?.id as string,
    event: (await q("INSERT INTO events (workspace_id, name, kind) VALUES ($1::uuid, 'Voice Expo', 'trade_show') RETURNING id", [ws])).rows[0]?.id as string,
  }));
}

async function runVoiceJob(client: TxClient, ws: string, captureId: string, port: ReturnType<typeof createTranscribeSpeech>, uploads: DirectUploads): Promise<string> {
  const handlers = voiceHandlers({ client, gateway: await liveText(), speech: () => port, allowSimulator: false, uploads: () => uploads });
  const job = await claimMineEventually(client, (j) => j.workspaceId === ws && j.queue === VOICE_QUEUE && j.payload.captureId === captureId);
  return runJob(client, job, { handlers, now: systemNow });
}

const captureRow = (pool: Pool, ws: string, id: string): Promise<Row> =>
  asRole(pool, "ap_app", ws, async (q) => (await q("SELECT voice_status, note, note_simulated, audio, audio_key, audio_type FROM captures WHERE id = $1::uuid", [id])).rows[0] ?? {});
const deleteJobs = (pool: Pool, ws: string): Promise<string[]> =>
  asRole(pool, "ap_app", ws, async (q) => (await q("SELECT payload->>'key' AS key FROM jobs WHERE workspace_id = $1::uuid AND queue = 'storage_delete' ORDER BY created_at", [ws])).rows.map((r) => String(r.key)));

test("CR2-P9, CR2-R37.2: a voice note in S3 is heard by Transcribe with no transaction open; the saved note drops its key and enqueues the S3 delete", { skip }, async () => {
  const inst = await instrumentedPool();
  const admin = await openPool();
  try {
    const client = workerClient(inst.pool);
    const { ws, member, event } = await setup(inst.pool);
    const key = rawKey(ws, "voice_note", randomUUID());
    const id = await syncVoice(client, ws, member, event, { key });
    const aws = stubTranscribe(inst, admin);
    const port = createTranscribeSpeech({ region: REGION, bucket: BUCKET, credentials: CREDS, storage: aws.storage, fetch: aws.fetch, sleep: async () => undefined });
    const u = fakeUploads();
    assert.equal(await runVoiceJob(client, ws, id, port, u.uploads), "done");
    assert.deepEqual(aws.seen.map((s) => s.target), ["StartTranscriptionJob", "GetTranscriptionJob", "DeleteTranscriptionJob"]);
    for (const s of aws.seen) assert.deepEqual([s.target, s.open, s.pgOpen, s.inJobTx], [s.target, 0, 0, false], "no transaction is open across an AWS call");
    assert.equal(aws.media(), `s3://${BUCKET}/${key}`, "Transcribe reads the recording where the phone put it");
    assert.deepEqual([u.reads, u.staged], [[], []], "the Worker never read or copied the recording");
    assert.deepEqual(aws.deleted, [`${key}.transcript.json`], "the transcript object is deleted");
    assert.deepEqual(await captureRow(inst.pool, ws, id), { voice_status: "done", note: "They want forty projectors by Monday.", note_simulated: false, audio: null, audio_key: null, audio_type: null });
    assert.deepEqual(await deleteJobs(inst.pool, ws), [key], "the recording's S3 delete is enqueued with the saved outcome");
  } finally {
    await inst.pool.end();
    await admin.end();
  }
});

test("CR2-R37.2: a failed or refused Transcribe job still drops the recording and enqueues its S3 delete", { skip }, async () => {
  const inst = await instrumentedPool();
  const admin = await openPool();
  try {
    const client = workerClient(inst.pool);
    for (const [opts, status] of [[{ status: "FAILED" as const }, "failed"], [{ denied: true }, "not_set_up"]] as const) {
      const { ws, member, event } = await setup(inst.pool);
      const key = rawKey(ws, "voice_note", randomUUID());
      const id = await syncVoice(client, ws, member, event, { key });
      const aws = stubTranscribe(inst, admin, opts);
      const port = createTranscribeSpeech({ region: REGION, bucket: BUCKET, credentials: CREDS, storage: aws.storage, fetch: aws.fetch, sleep: async () => undefined });
      assert.equal(await runVoiceJob(client, ws, id, port, fakeUploads().uploads), "done", status);
      const row = await captureRow(inst.pool, ws, id);
      assert.deepEqual([row.voice_status, row.audio_key, row.audio_type], [status, null, null], status);
      assert.deepEqual(await deleteJobs(inst.pool, ws), [key], status);
      assert.ok(aws.seen.some((s) => s.target === "DeleteTranscriptionJob"), `${status}: the job is deleted too`);
      for (const s of aws.seen) assert.deepEqual([s.open, s.pgOpen], [0, 0]);
    }
  } finally {
    await inst.pool.end();
    await admin.end();
  }
});

test("CR2-R37.2: a recording still held in Postgres is staged for Transcribe, the copy is deleted, and the bytes go with the outcome", { skip }, async () => {
  const inst = await instrumentedPool();
  const admin = await openPool();
  try {
    const client = workerClient(inst.pool);
    const { ws, member, event } = await setup(inst.pool);
    const id = await syncVoice(client, ws, member, event, { bytes: WEBM });
    const aws = stubTranscribe(inst, admin);
    const port = createTranscribeSpeech({ region: REGION, bucket: BUCKET, credentials: CREDS, storage: aws.storage, fetch: aws.fetch, sleep: async () => undefined });
    const u = fakeUploads();
    assert.equal(await runVoiceJob(client, ws, id, port, u.uploads), "done");
    assert.equal(u.staged.length, 1);
    assert.deepEqual(u.discarded, u.staged, "the staged copy is deleted");
    assert.equal(aws.media(), `s3://${BUCKET}/${u.staged[0]}`);
    const row = await captureRow(inst.pool, ws, id);
    assert.deepEqual([row.voice_status, row.audio, row.audio_type], ["done", null, null]);
    assert.deepEqual(await deleteJobs(inst.pool, ws), [], "no key was ever stored on the row");
  } finally {
    await inst.pool.end();
    await admin.end();
  }
});
