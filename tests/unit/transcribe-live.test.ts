// CR-02 W3-E10 (CR2-R37.2, decision D8; CR2-P9; AC-R28.1b, AC-R28.6b): the live Amazon Transcribe adapter against a stub of the
// AWS API. Every request is SigV4 signed (checked here by an independent signer), the job starts on the recording's s3:// URI
// with its transcript under raw/, polling is bounded, the transcript is read from S3, and the transcript object and the job are
// deleted whatever the outcome (success, failure, timeout, refusal). Then the capture_voice job with this port: the recording's
// key is passed as a URI and never read, bytes still in Postgres are staged and that copy deleted whatever the outcome, and
// voice notes are switched on only when configured (transcribeConfigured).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import {
  DEFAULT_MAX_WAIT_MS, TRANSCRIBE_LANGUAGES, TRANSCRIBE_NOT_ALLOWED, TRANSCRIBE_NOT_CONFIGURED, TranscribeError, TranscribeTimeout,
  createTranscribeSpeech, readsFromS3, signPost, transcribeConfigured, transcriptOf, type StoredSpeechRequest, type TranscribeOptions,
} from "../../src/platform/ai-live/transcribe.ts";
import { signJsonRequest } from "../../src/platform/storage/s3.ts";
import { rawKey } from "../../src/platform/storage/raw-keys.ts";
import { SpeechNotConfigured, voiceNotesAvailable } from "../../src/platform/ports/index.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import { InsideJobTransaction, callHandler, runJob, staged, type ClaimedJob } from "../../src/platform/jobs/index.ts";
import { createGateway, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorSpeech } from "../../src/platform/simulators/speech.ts";
import { processVoiceNote, VOICE_TRANSCRIBE, type StoredVoiceNote, type VoiceDeps, type VoiceOutcome } from "../../src/modules/capture/voice.ts";
import type { DirectUploads } from "../../src/platform/storage/direct-upload.ts";
import type { TxClient } from "../../src/platform/tenancy/index.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const OTHER_WS = "22222222-2222-4222-8222-222222222222";
const BUCKET = "ap-uploads-test";
const REGION = "ap-south-1";
const HOST = `transcribe.${REGION}.amazonaws.com`;
// Assembled so the secret scanner does not read the fake keys as real ones.
const CREDS = { accessKeyId: ["AK", "IA", "EXAMPLE", "TRANSCRIBE"].join(""), secretAccessKey: ["wJalr", "XUtnFEMI", "K7MDENG", "bPxRfiCYEXAMPLEKEY"].join("/"), sessionToken: "session-token-example" };
const UPLOAD = "0b9d2c1e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const KEY = rawKey(WS, "voice_note", UPLOAD);
const URI = `s3://${BUCKET}/${KEY}`;
const OUTPUT_KEY = `${KEY}.transcript.json`;
const JOB = `ap-voice-${UPLOAD}`;
const NOW = new Date("2026-12-04T09:30:00Z");
const ctx = { workspaceId: WS, clockOffsetDays: 0 };
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 7, 7, 7]);

// ---------- an independent SigV4 check, written from the AWS documentation ----------

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const mac = (k: string | Buffer, d: string) => createHmac("sha256", k).update(d).digest();

/** Recomputes the signature of a received request and says what is wrong with it, or null when it is right. */
function checkSignature(url: string, headers: Record<string, string>, body: string, secret: string): string | null {
  const auth = headers.authorization ?? "";
  const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(auth);
  if (!m) return "authorization header shape";
  const [, , date, region, service, signedList, signature] = m as unknown as string[];
  if (region !== REGION || service !== "transcribe") return "credential scope";
  const signed = signedList!.split(";");
  for (const need of ["content-type", "host", "x-amz-date", "x-amz-target", "x-amz-security-token"]) if (!signed.includes(need)) return `${need} is not signed`;
  const all: Record<string, string> = { ...headers, host: new URL(url).host };
  const stamp = all["x-amz-date"] ?? "";
  if (stamp.slice(0, 8) !== date) return "date";
  const canonical = ["POST", new URL(url).pathname, "", signed.map((n) => `${n}:${(all[n] ?? "").trim()}\n`).join(""), signed.join(";"), hex(body)].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, `${date}/${region}/${service}/aws4_request`, hex(canonical)].join("\n");
  const key = mac(mac(mac(mac(`AWS4${secret}`, date!), region!), service!), "aws4_request");
  return createHmac("sha256", key).update(toSign).digest("hex") === signature ? null : "signature mismatch";
}

// ---------- a stub of the AWS API: Transcribe and the bucket ----------

type Status = "QUEUED" | "IN_PROGRESS" | "COMPLETED" | "FAILED";
interface StubOptions {
  /** Statuses GetTranscriptionJob answers in turn; the last repeats. */
  statuses?: Status[];
  /** An error StartTranscriptionJob answers instead of starting. */
  startError?: { status: number; type: string };
  /** Errors GetTranscriptionJob answers before its statuses, one per poll. */
  pollErrors?: { status: number; type: string }[];
  transcript?: unknown;
  /** The media URI the job reports (default: the one it was started on). */
  reportedMedia?: string;
}

interface Stub {
  fetch: NonNullable<TranscribeOptions["fetch"]>;
  storage: TranscribeOptions["storage"];
  calls: string[];
  started: Record<string, unknown>[];
  deletedJobs: string[];
  deletedObjects: string[];
  objects: Map<string, Uint8Array>;
  problems: string[];
}

function stubAws(o: StubOptions = {}): Stub {
  const s: Stub = { fetch: undefined as never, storage: undefined as never, calls: [], started: [], deletedJobs: [], deletedObjects: [], objects: new Map(), problems: [] };
  const statuses = o.statuses ?? ["QUEUED", "IN_PROGRESS", "COMPLETED"];
  const pollErrors = [...(o.pollErrors ?? [])];
  let polls = 0;
  let job: { name: string; media: string; outKey: string } | null = null;
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/x-amz-json-1.1" } });
  const fail = (status: number, type: string) => answer(status, { __type: `com.amazonaws.transcribe#${type}`, message: "stub" });
  s.fetch = async (url, init) => {
    const headers = init?.headers ?? {};
    const body = init?.body ?? "";
    if (url !== `https://${HOST}/` || init?.method !== "POST") s.problems.push(`unexpected request ${init?.method} ${url}`);
    if (headers["content-type"] !== "application/x-amz-json-1.1") s.problems.push("content type");
    const bad = checkSignature(url, headers, body, CREDS.secretAccessKey);
    if (bad) s.problems.push(bad);
    if (!init?.signal) s.problems.push("no timeout signal");
    const target = headers["x-amz-target"] ?? "";
    const payload = JSON.parse(body) as Record<string, unknown>;
    s.calls.push(target.replace("Transcribe.", ""));
    if (target === "Transcribe.StartTranscriptionJob") {
      s.started.push(payload);
      if (o.startError) return fail(o.startError.status, o.startError.type);
      const outKey = String(payload.OutputKey);
      job = { name: String(payload.TranscriptionJobName), media: String((payload.Media as Record<string, unknown>).MediaFileUri), outKey };
      return answer(200, { TranscriptionJob: { TranscriptionJobName: job.name, TranscriptionJobStatus: "QUEUED" } });
    }
    if (target === "Transcribe.GetTranscriptionJob") {
      const e = pollErrors.shift();
      if (e) return fail(e.status, e.type);
      const name = String(payload.TranscriptionJobName);
      const status = statuses[Math.min(polls, statuses.length - 1)]!;
      polls += 1;
      const media = o.reportedMedia ?? job?.media ?? URI;
      if (status === "COMPLETED") {
        const out = job?.outKey ?? OUTPUT_KEY;
        s.objects.set(out, new TextEncoder().encode(JSON.stringify(o.transcript ?? { jobName: name, results: { language_code: "hi-IN", transcripts: [{ transcript: "they want forty projectors by Monday" }] } })));
      }
      return answer(200, { TranscriptionJob: { TranscriptionJobName: name, TranscriptionJobStatus: status, Media: { MediaFileUri: media }, LanguageCode: "hi-IN", ...(status === "FAILED" ? { FailureReason: "stub failure" } : {}) } });
    }
    if (target === "Transcribe.DeleteTranscriptionJob") {
      s.deletedJobs.push(String(payload.TranscriptionJobName));
      return answer(200, {});
    }
    return fail(400, "UnknownOperationException");
  };
  s.storage = {
    get: async (key: string, opts?: { maxBytes?: number }) => {
      const b = s.objects.get(key) ?? null;
      if (b && opts?.maxBytes !== undefined && b.length > opts.maxBytes) throw new Error("too large");
      return b;
    },
    delete: async (key: string) => {
      s.deletedObjects.push(key);
      s.objects.delete(key);
    },
  };
  return s;
}

function adapter(stub: Stub, over: Partial<TranscribeOptions> = {}) {
  const sleeps: number[] = [];
  const port = createTranscribeSpeech({
    region: REGION,
    bucket: BUCKET,
    credentials: CREDS,
    storage: stub.storage,
    fetch: stub.fetch,
    now: () => NOW,
    sleep: async (ms) => void sleeps.push(ms),
    ...over,
  });
  return { port, sleeps };
}

const REQ: StoredSpeechRequest = { purpose: VOICE_TRANSCRIBE, workspaceId: WS, mediaUri: URI, mimeType: "audio/webm" };

// ---------- signing ----------

test("signPost signs as signJsonRequest does for plain JSON, and signs x-amz-target and the session token for Transcribe", () => {
  const i = { service: "bedrock", host: "bedrock-runtime.ap-south-1.amazonaws.com", path: "/model/x/converse", body: '{"a":1}', region: REGION, credentials: CREDS, now: NOW };
  assert.deepEqual(signPost({ ...i, contentType: "application/json" }), signJsonRequest(i));
  const h = signPost({ service: "transcribe", host: HOST, path: "/", body: "{}", region: REGION, credentials: CREDS, now: NOW, contentType: "application/x-amz-json-1.1", extra: { "x-amz-target": "Transcribe.GetTranscriptionJob" } });
  assert.equal(checkSignature(`https://${HOST}/`, h, "{}", CREDS.secretAccessKey), null);
  assert.match(h.authorization ?? "", /SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target,/);
  assert.equal(h["x-amz-date"], "20261204T093000Z");
  // A changed body or target no longer matches its signature.
  assert.equal(checkSignature(`https://${HOST}/`, h, '{"x":1}', CREDS.secretAccessKey), "signature mismatch");
  assert.equal(checkSignature(`https://${HOST}/`, { ...h, "x-amz-target": "Transcribe.DeleteTranscriptionJob" }, "{}", CREDS.secretAccessKey), "signature mismatch");
});

// ---------- the adapter ----------

test("a voice note is heard by a Transcribe batch job on its S3 URI; the transcript and the job are deleted afterwards", async () => {
  const stub = stubAws();
  const { port, sleeps } = adapter(stub);
  assert.equal(readsFromS3(port), true);
  assert.deepEqual([port.kind, port.model], ["live", "amazon-transcribe"]);
  const heard = await port.transcribeStored(REQ);
  assert.deepEqual(heard, { text: "they want forty projectors by Monday", language: "hi-IN" });
  assert.deepEqual(stub.problems, [], "every request was signed and well formed");
  assert.deepEqual(stub.calls, ["StartTranscriptionJob", "GetTranscriptionJob", "GetTranscriptionJob", "GetTranscriptionJob", "DeleteTranscriptionJob"]);
  assert.deepEqual(stub.started[0], {
    TranscriptionJobName: JOB,
    Media: { MediaFileUri: URI },
    MediaFormat: "webm",
    IdentifyLanguage: true,
    LanguageOptions: [...TRANSCRIBE_LANGUAGES],
    OutputBucketName: BUCKET,
    OutputKey: OUTPUT_KEY,
  });
  assert.ok(OUTPUT_KEY.startsWith(`raw/${WS}/voice_note/`), "the transcript sits under raw/, inside the 7-day rule");
  assert.deepEqual(stub.deletedJobs, [JOB]);
  assert.deepEqual(stub.deletedObjects, [OUTPUT_KEY]);
  assert.equal(stub.objects.size, 0, "nothing of the voice note is left in the bucket by the adapter");
  assert.deepEqual(sleeps, [2_000, 3_000], "waits between polls");
});

test("each container the phone records maps to its MediaFormat; anything else is refused before any call", async () => {
  for (const [mime, format] of [["audio/ogg", "ogg"], ["audio/mp4", "mp4"]] as const) {
    const stub = stubAws();
    await adapter(stub).port.transcribeStored({ ...REQ, mimeType: mime });
    assert.equal(stub.started[0]?.MediaFormat, format);
  }
  const stub = stubAws();
  await assert.rejects(adapter(stub).port.transcribeStored({ ...REQ, mimeType: "audio/wav" }), (e: unknown) => e instanceof TranscribeError && e.code === "MediaFormat");
  assert.deepEqual(stub.calls.filter((c) => c === "StartTranscriptionJob"), []);
});

test("a recording of another workspace, another bucket or another purpose is refused before any call", async () => {
  for (const mediaUri of [
    `s3://${BUCKET}/${rawKey(OTHER_WS, "voice_note", UPLOAD)}`,
    `s3://other-bucket/${KEY}`,
    `s3://${BUCKET}/${rawKey(WS, "card_photo", UPLOAD)}`,
    `s3://${BUCKET}/raw/${WS}/voice_note/../x`,
    "https://example.com/a.webm",
  ]) {
    const stub = stubAws();
    await assert.rejects(adapter(stub).port.transcribeStored({ ...REQ, mediaUri }), (e: unknown) => e instanceof TranscribeError && e.code === "ForeignMedia", mediaUri);
    assert.deepEqual(stub.calls, [], mediaUri);
  }
});

test("a FAILED job throws, and the transcript object and the job are still deleted", async () => {
  const stub = stubAws({ statuses: ["IN_PROGRESS", "FAILED"] });
  await assert.rejects(adapter(stub).port.transcribeStored(REQ), (e: unknown) => e instanceof TranscribeError && e.code === "JobFailed" && !e.message.includes(KEY));
  assert.deepEqual(stub.deletedJobs, [JOB]);
  assert.deepEqual(stub.deletedObjects, [OUTPUT_KEY]);
});

test("polling is bounded: a job still running after maxWaitMs times out, and is cleaned up", async () => {
  const stub = stubAws({ statuses: ["IN_PROGRESS"] });
  const { port, sleeps } = adapter(stub);
  await assert.rejects(port.transcribeStored(REQ), TranscribeTimeout);
  const waited = sleeps.reduce((a, b) => a + b, 0);
  assert.ok(waited <= DEFAULT_MAX_WAIT_MS, `waited ${waited} ms`);
  assert.ok(waited > DEFAULT_MAX_WAIT_MS - 10_000, "it waited close to the bound before giving up");
  assert.equal(stub.calls.filter((c) => c === "GetTranscriptionJob").length, sleeps.length + 1);
  assert.deepEqual([stub.deletedJobs, stub.deletedObjects], [[JOB], [OUTPUT_KEY]]);
  // A tighter bound is honoured too.
  const quick = stubAws({ statuses: ["QUEUED"] });
  const q = adapter(quick, { maxWaitMs: 4_000, pollMs: [1_000] });
  await assert.rejects(q.port.transcribeStored(REQ), TranscribeTimeout);
  assert.deepEqual(q.sleeps, [1_000, 1_000, 1_000, 1_000]);
});

test("missing IAM permissions read as 'not set up' (a refusal), and nothing is left behind", async () => {
  for (const startError of [{ status: 400, type: "AccessDeniedException" }, { status: 403, type: "UnrecognizedClientException" }]) {
    const stub = stubAws({ startError });
    await assert.rejects(adapter(stub).port.transcribeStored(REQ), (e: unknown) => e instanceof SpeechNotConfigured && e.message === TRANSCRIBE_NOT_ALLOWED);
    assert.deepEqual(stub.calls, ["StartTranscriptionJob", "DeleteTranscriptionJob"]);
    assert.deepEqual(stub.deletedObjects, [OUTPUT_KEY]);
  }
});

test("a job of the same name (an earlier try) is polled instead of started twice; one on other media is never read", async () => {
  const stub = stubAws({ startError: { status: 400, type: "ConflictException" }, statuses: ["COMPLETED"] });
  assert.equal((await adapter(stub).port.transcribeStored(REQ)).text, "they want forty projectors by Monday");
  assert.deepEqual(stub.calls, ["StartTranscriptionJob", "GetTranscriptionJob", "DeleteTranscriptionJob"]);
  const other = stubAws({ startError: { status: 400, type: "ConflictException" }, statuses: ["COMPLETED"], reportedMedia: `s3://${BUCKET}/${rawKey(WS, "voice_note", randomUUID())}` });
  await assert.rejects(adapter(other).port.transcribeStored(REQ), (e: unknown) => e instanceof TranscribeError && e.code === "OtherMedia");
});

test("throttling waits and polls again; three server errors in a row give up; a bad start request is not retried", async () => {
  const throttled = stubAws({ pollErrors: [{ status: 400, type: "LimitExceededException" }, { status: 400, type: "ThrottlingException" }, { status: 500, type: "InternalFailureException" }], statuses: ["COMPLETED"] });
  assert.equal((await adapter(throttled).port.transcribeStored(REQ)).language, "hi-IN");
  const down = stubAws({ pollErrors: [500, 502, 503].map((status) => ({ status, type: "InternalFailureException" })) });
  await assert.rejects(adapter(down).port.transcribeStored(REQ), (e: unknown) => e instanceof TranscribeError && e.status === 503);
  assert.deepEqual(down.deletedJobs, [JOB]);
  const bad = stubAws({ startError: { status: 400, type: "BadRequestException" } });
  await assert.rejects(adapter(bad).port.transcribeStored(REQ), (e: unknown) => e instanceof TranscribeError && e.code === "BadRequestException");
  assert.deepEqual(bad.calls, ["StartTranscriptionJob", "DeleteTranscriptionJob"]);
});

test("a transcript that is missing or not Transcribe's shape is refused; an empty one is heard as empty", async () => {
  assert.deepEqual(transcriptOf({ results: { transcripts: [{ transcript: " a " }, { transcript: "b" }], language_code: "ta-IN" } }), { text: "a b", language: "ta-IN" });
  assert.equal(transcriptOf({ results: { transcripts: [{ transcript: 3 }] } }), null);
  assert.equal(transcriptOf({ results: {} }), null);
  assert.equal(transcriptOf("text"), null);
  const odd = stubAws({ transcript: { results: { items: [] } } });
  await assert.rejects(adapter(odd).port.transcribeStored(REQ), (e: unknown) => e instanceof TranscribeError && e.code === "InvalidShape");
  assert.deepEqual(odd.deletedObjects, [OUTPUT_KEY]);
  const empty = stubAws({ transcript: { results: { transcripts: [{ transcript: "" }] } } });
  assert.deepEqual(await adapter(empty).port.transcribeStored(REQ), { text: "", language: "hi-IN" });
});

/** A fake job client: keeps the staged job's steps, answers every other statement with one row. */
function fakeJobClient(): TxClient {
  const steps: Record<string, unknown> = {};
  return {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith("SELECT steps FROM jobs")) return { rows: [{ steps: JSON.parse(JSON.stringify(steps)) }] };
      if (sql.startsWith("SELECT steps -> $2::text AS done")) return { rows: [{ done: steps[String(params[1])] ?? null }] };
      if (sql.startsWith("UPDATE jobs SET steps")) {
        steps[String(params[1])] = JSON.parse(String(params[2]));
        return { rows: [{ id: "j" }] };
      }
      return { rows: [{ id: "j" }] };
    },
  } as unknown as TxClient;
}

test("CR2-P9: the adapter refuses to run inside a job transaction, and runs as a staged step", async () => {
  const stub = stubAws();
  const { port } = adapter(stub);
  const job: ClaimedJob = { id: randomUUID(), workspaceId: WS, queue: "p9_transcribe", payload: {}, idempotencyKey: "k", attempts: 1, leaseToken: randomUUID() };
  const seen: unknown[] = [];
  // A classic handler runs inside the job's transaction, which runJob marks.
  const classic = async () => {
    await port.transcribeStored(REQ).catch((e: unknown) => void seen.push(e));
  };
  assert.equal(await runJob(fakeJobClient(), job, { handlers: { p9_transcribe: classic }, now: () => NOW }), "done");
  assert.ok(seen[0] instanceof InsideJobTransaction, "refused inside the transaction");
  assert.deepEqual(stub.calls, [], "no AWS call was made");
  const heard: string[] = [];
  const handler = staged(async (_j, scope) => void heard.push((await scope.step("hear", () => port.transcribeStored(REQ))).text));
  assert.equal(await runJob(fakeJobClient(), job, { handlers: { p9_transcribe: handler }, now: () => NOW }), "done");
  assert.deepEqual(heard, ["they want forty projectors by Monday"]);
  assert.equal(stub.calls[0], "StartTranscriptionJob");
  // callHandler (tests and tools) runs the same staged handler on one client.
  await callHandler(handler, job, fakeJobClient());
  assert.equal(heard.length, 2);
});

test("without options the adapter refuses every call with the existing words", async () => {
  const off = createTranscribeSpeech();
  assert.equal(readsFromS3(off), false);
  await assert.rejects(off.transcribe({ purpose: VOICE_TRANSCRIBE, audio: WEBM, mimeType: "audio/webm" }), (e: unknown) => e instanceof SpeechNotConfigured && e.message === TRANSCRIBE_NOT_CONFIGURED);
  // The configured adapter takes no bytes: it reads the recording in S3.
  await assert.rejects(adapter(stubAws()).port.transcribe({ purpose: VOICE_TRANSCRIBE, audio: WEBM, mimeType: "audio/webm" }), SpeechNotConfigured);
});

// ---------- configured or not (D8) ----------

const base = { NODE_ENV: "production", APP_BASE_URL: "https://a.example.com", DATABASE_URL: "postgres://u:p@db.test:5432/d", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32) };
const live = { ...base, SANDBOX_MODE: "false", AI_MODE: "live", S3_BUCKET: BUCKET, AWS_REGION: REGION };

test("D8: voice notes are on in production only when Transcribe is switched on with live AI, a bucket and a region", () => {
  assert.equal(transcribeConfigured(parseEnv(live), true), true);
  assert.equal(transcribeConfigured(parseEnv(live), false), false, "off until the owner switches it on");
  assert.equal(transcribeConfigured(parseEnv({ ...live, SANDBOX_MODE: "true" }), true), false, "Sandbox_Mode keeps the Simulator");
  assert.equal(transcribeConfigured(parseEnv({ ...live, AI_MODE: "simulator" }), true), false);
  assert.equal(transcribeConfigured(parseEnv({ ...live, NODE_ENV: "development" }), true), false, "only production stores recordings in S3");
  assert.equal(transcribeConfigured(parseEnv({ ...live, S3_BUCKET: "" }), true), false);
  assert.equal(transcribeConfigured(parseEnv({ ...live, AWS_REGION: "" }), true), false);
  // Expo Mode offers voice notes on a live production site exactly when it is configured.
  assert.equal(voiceNotesAvailable(parseEnv(live), transcribeConfigured(parseEnv(live), true)), true);
  assert.equal(voiceNotesAvailable(parseEnv(live), transcribeConfigured(parseEnv(live), false)), false);
});

// ---------- the capture_voice job with Transcribe ----------

interface Uploads {
  uploads: DirectUploads;
  staged: string[];
  discarded: string[];
  reads: string[];
}

function fakeUploads(opts: { stageFails?: boolean } = {}): Uploads {
  const u: Uploads = { uploads: undefined as never, staged: [], discarded: [], reads: [] };
  const no = async () => {
    throw new Error("not used");
  };
  u.uploads = {
    origin: `https://${BUCKET}.s3.${REGION}.amazonaws.com`,
    ticket: no,
    received: no,
    open: no,
    read: async (_ws, _rule, key) => {
      u.reads.push(String(key));
      return { ok: true, bytes: WEBM };
    },
    uri: (ws, _rule, key) => (typeof key === "string" && key.startsWith(`raw/${ws}/voice_note/`) ? `s3://${BUCKET}/${key}` : null),
    stage: async (ws) => {
      if (opts.stageFails) throw new Error("S3 put failed");
      const key = rawKey(ws, "voice_note", randomUUID());
      u.staged.push(key);
      return { ok: true, key };
    },
    discard: async (key) => void u.discarded.push(String(key)),
  };
  return u;
}

async function voiceGateway(): Promise<Gateway> {
  const text = { kind: "live" as const, model: "test-text", generate: async () => ({ output: { text: "They want forty projectors by Monday.", language: "en" }, tokens: 10 }) };
  return createGateway({ text, purposes: { [VOICE_TRANSCRIBE]: await loadPurpose("prompts", VOICE_TRANSCRIBE) }, budget: { reserve: async () => true, adjust: async () => undefined }, dailyTokenBudget: 1_000_000, record: async () => {}, clockMs: () => 0 });
}

async function voiceJob(stored: Partial<StoredVoiceNote>, speech: VoiceDeps["speech"], uploads: DirectUploads | null, allowSimulator = false) {
  const saved: VoiceOutcome[] = [];
  const deps: VoiceDeps = {
    load: async () => ({ id: "c1", voiceStatus: "waiting", audio: null, audioKey: null, audioType: "webm", note: null, ...stored }),
    speech,
    allowSimulator,
    gateway: await voiceGateway(),
    uploads: () => uploads,
    save: async (_ws, _id, o) => void saved.push(o),
    deleteAudio: async () => undefined,
  };
  return { status: await processVoiceNote(deps, WS, "c1", ctx), saved };
}

test("the job passes a recording's S3 URI to Transcribe and never reads it; the note is saved, not Simulated", async () => {
  const stub = stubAws();
  const u = fakeUploads();
  const { port } = adapter(stub);
  const r = await voiceJob({ audioKey: KEY }, () => port, u.uploads);
  assert.equal(r.status, "done");
  assert.deepEqual(r.saved.map((o) => [o.status, o.note, o.simulated]), [["done", "They want forty projectors by Monday.", false]]);
  assert.equal(stub.started[0] && (stub.started[0].Media as Record<string, unknown>).MediaFileUri, URI);
  assert.deepEqual([u.reads, u.staged, u.discarded], [[], [], []], "the recording stays in S3; the saved outcome drops its key (migration 0048 deletes it)");
});

test("a recording still in Postgres is staged under raw/ for Transcribe, and the copy is deleted after a success and after a failure", async () => {
  for (const statuses of [["COMPLETED"], ["FAILED"], ["IN_PROGRESS"]] as Status[][]) {
    const stub = stubAws({ statuses });
    const u = fakeUploads();
    const { port } = adapter(stub, { maxWaitMs: 5_000, pollMs: [1_000] });
    const r = await voiceJob({ audio: WEBM }, () => port, u.uploads);
    assert.equal(r.status, statuses[0] === "COMPLETED" ? "done" : "failed", statuses.join());
    assert.equal(u.staged.length, 1);
    assert.deepEqual(u.discarded, u.staged, "the staged copy is gone whatever the outcome");
    assert.equal((stub.started[0]?.Media as Record<string, unknown>).MediaFileUri, `s3://${BUCKET}/${u.staged[0]}`);
    assert.deepEqual(stub.deletedJobs.length, 1);
  }
  // Refused (no IAM grant): stored as not set up, and the copy goes all the same.
  const denied = stubAws({ startError: { status: 400, type: "AccessDeniedException" } });
  const u = fakeUploads();
  const r = await voiceJob({ audio: WEBM }, () => adapter(denied).port, u.uploads);
  assert.equal(r.status, "not_set_up");
  assert.deepEqual(u.discarded, u.staged);
  // A failed stage is a failed voice note; nothing reached Transcribe.
  const s3down = stubAws();
  const r2 = await voiceJob({ audio: WEBM }, () => adapter(s3down).port, fakeUploads({ stageFails: true }).uploads);
  assert.deepEqual([r2.status, s3down.calls], ["failed", []]);
});

test("Transcribe without S3 storage reads 'not set up'; the Simulator still reads a recording from S3 as before", async () => {
  const stub = stubAws();
  const r = await voiceJob({ audioKey: KEY }, () => adapter(stub).port, null);
  assert.deepEqual([r.status, stub.calls], ["not_set_up", []]);
  const sim = () => new SimulatorSpeech({ [VOICE_TRANSCRIBE]: { text: "they want forty projectors by Monday", language: "en" } });
  const u = fakeUploads();
  const r2 = await voiceJob({ audioKey: KEY }, sim, u.uploads, true);
  assert.deepEqual([r2.status, u.reads], ["done", [KEY]], "a port that takes bytes gets them read from S3 with the voice note limit");
  // Where the Simulator may not answer, nothing is read at all.
  const u2 = fakeUploads();
  assert.deepEqual([(await voiceJob({ audioKey: KEY }, sim, u2.uploads)).status, u2.reads], ["not_set_up", []]);
});
