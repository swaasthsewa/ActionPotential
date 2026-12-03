// Live AiSpeechPort for AI_MODE=live (AC-R28.1b; CR-01 task 50.3; CR-02 W3-E10, CR2-R37.2, decision D8): Amazon Transcribe
// batch, the AWS-native speech to text, with no AWS SDK (SigV4 signed here with node:crypto, as storage/s3.ts and bedrock.ts do).
//
// How one voice note is heard (createTranscribeSpeech with options):
//   1. The recording is already an object in the private bucket under raw/ (the phone PUT it there, CR2-R37.1). The capture_voice
//      job passes its s3:// URI (DirectUploads.uri); a recording still held in Postgres is first staged under raw/ by the job.
//   2. StartTranscriptionJob, named after the recording's upload id (so a retry after a crash finds the same job instead of
//      starting a second one), with automatic language identification over English, Hindi and Tamil (India), and the transcript
//      written back to the same bucket under raw/ (OutputKey), so the bucket's 7-day raw/ rule covers it too.
//   3. GetTranscriptionJob is polled with growing waits, never longer than `maxWaitMs` in all (default 180 s, inside the job
//      lease). A FAILED job, a timeout or an unusable answer throws, which the job stores as "failed".
//   4. The transcript JSON is read from S3 (at most 1 MB), and then, whatever happened, the transcript object and the
//      Transcribe job are deleted. The recording itself is deleted by the capture_voice job with the saved outcome (migration
//      0048's trigger enqueues the S3 delete), and a staged copy by the job straight after this call, whatever the outcome.
// No database transaction is open across any of these calls: the job runs them as a staged step (CR2-P9), and this adapter
// refuses to run inside a job transaction.
//
// Without options (TRANSCRIBE_ENABLED off, or no bucket, region or credentials) the adapter refuses every call with
// SpeechNotConfigured, which the capture_voice job reports as "voice notes cannot be turned into text on this site yet" (and
// deletes the recording, as every outcome does); Expo Mode then does not offer voice notes (voiceNotesAvailable).
// UNVERIFIED against real AWS (no network here): tests/unit/transcribe-live.test.ts runs it against a stub of the AWS API, and
// tests/smoke/transcribe-live.ts is the live smoke test the owner runs once the IAM grant is in place.
import { createHash, createHmac } from "node:crypto";
import { systemNow } from "../clock/index.ts";
import type { Config } from "../config/index.ts";
import { assertNoJobTransaction } from "../jobs/index.ts";
import { SpeechNotConfigured, type AiSpeechPort, type AiSpeechResponse } from "../ports/index.ts";
import { parseRawKey } from "../storage/raw-keys.ts";
import type { CredentialSource, S3Credentials, S3Storage } from "../storage/s3.ts";

export const TRANSCRIBE_MODEL = "amazon-transcribe";
export const TRANSCRIBE_NOT_CONFIGURED =
  "Amazon Transcribe is not set up for this site: it runs only with live AI, an S3 bucket and TRANSCRIBE_ENABLED switched on after the owner grants its permissions.";
/** The refusal when the service answers that this site's role may not use it (the IAM grant is missing). */
export const TRANSCRIBE_NOT_ALLOWED = "Amazon Transcribe refused this site's credentials: the IAM permissions for it are not granted yet.";

/** The languages Transcribe may identify in a booth voice note (StartTranscriptionJob LanguageOptions). */
export const TRANSCRIBE_LANGUAGES = ["en-IN", "hi-IN", "ta-IN"] as const;
/** The longest wait for one job, all polls together. The Worker's lease is 300 s and is renewed while a job runs. */
export const DEFAULT_MAX_WAIT_MS = 180_000;
/** Waits between polls; the last one repeats. A 60-second recording usually takes 15 to 60 seconds. */
export const DEFAULT_POLL_MS: readonly number[] = [2_000, 3_000, 5_000, 5_000, 10_000];
/** The transcript file Transcribe writes is a few kB for 60 seconds of speech; anything over this is refused unread. */
export const MAX_TRANSCRIPT_BYTES = 1024 * 1024;
/** Consecutive failed polls (network or 5xx) before the job gives up. Throttling waits and polls again. */
const MAX_POLL_ERRORS = 3;

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>;

/** A recording in this site's bucket, for a port that reads it there (Amazon Transcribe batch). */
export interface StoredSpeechRequest {
  /** The AI_Purpose the transcript is for: `voice_transcribe`. */
  purpose: string;
  /** The capture's workspace: the media key must be one of its raw voice_note keys. */
  workspaceId: string;
  /** `s3://<bucket>/raw/<workspace>/voice_note/<id>` (DirectUploads.uri). */
  mediaUri: string;
  /** The sniffed container: audio/webm, audio/ogg or audio/mp4. */
  mimeType: string;
}

/** A speech port that reads the recording from S3 by its URI instead of taking its bytes (W3-E10). */
export interface StoredSpeechPort extends AiSpeechPort {
  readonly reads: "s3";
  transcribeStored(req: StoredSpeechRequest): Promise<AiSpeechResponse>;
}

/** True for a port that hears a recording by its S3 URI (the capture_voice job then passes the URI, not the bytes). */
export const readsFromS3 = (p: AiSpeechPort): p is StoredSpeechPort =>
  (p as Partial<StoredSpeechPort>).reads === "s3" && typeof (p as Partial<StoredSpeechPort>).transcribeStored === "function";

export interface TranscribeOptions {
  region: string;
  /** The private upload bucket: Transcribe reads the recording there and writes its transcript under raw/. */
  bucket: string;
  credentials: CredentialSource;
  /** The S3 adapter on the same bucket: reads the transcript Transcribe wrote and deletes it. */
  storage: Pick<S3Storage, "get" | "delete">;
  /** Override for tests. Default `transcribe.<region>.amazonaws.com`. */
  host?: string;
  fetch?: FetchLike;
  now?: () => Date;
  /** Waits between polls (tests pass one that returns at once). */
  sleep?: (ms: number) => Promise<void>;
  maxWaitMs?: number;
  pollMs?: readonly number[];
  /** Per-request timeout. Default 15 seconds. */
  timeoutMs?: number;
  languages?: readonly string[];
}

/** A Transcribe API or job failure. The message names the operation and a code, never a key, URI, header or body text. */
export class TranscribeError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(op: string, code: string, status = 0) {
    super(`Amazon Transcribe ${op} failed (${code}${status ? `, status ${status}` : ""})`);
    this.name = "TranscribeError";
    this.code = code;
    this.status = status;
  }
}

/** The job did not finish within maxWaitMs. */
export class TranscribeTimeout extends Error {
  constructor(waitedMs: number) {
    super(`Amazon Transcribe did not finish within ${Math.round(waitedMs / 1000)} seconds`);
    this.name = "TranscribeTimeout";
  }
}

/**
 * Whether live voice notes are switched on for this site (D8): the owner's switch (TRANSCRIBE_ENABLED, passed in so this module
 * reads no key it does not own), live AI outside Sandbox_Mode, and a production site with an S3 bucket and region (the only
 * sites whose storage port is S3, so the recording is in the bucket where Transcribe can read it). Credentials are checked
 * where the adapter is built (src/composition.ts).
 */
export function transcribeConfigured(config: Pick<Config, "get">, enabled: boolean): boolean {
  return (
    enabled &&
    !config.get("SANDBOX_MODE") &&
    config.get("AI_MODE") === "live" &&
    config.get("NODE_ENV") === "production" &&
    !!config.get("S3_BUCKET") &&
    !!config.get("AWS_REGION")
  );
}

// ---------- SigV4 for the AWS JSON 1.1 protocol ----------

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
const hmac = (key: string | Buffer, data: string): Buffer => createHmac("sha256", key).update(data).digest();
const amzDate = (d: Date): string => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export interface SignedPost {
  service: string;
  host: string;
  /** Always "/" for the JSON protocols. */
  path: string;
  body: string;
  region: string;
  credentials: S3Credentials;
  now: Date;
  contentType: string;
  /** Further headers to send and sign, lower-case names (for example x-amz-target). */
  extra?: Record<string, string>;
}

/**
 * Header-signed SigV4 POST. Every header sent is signed, x-amz-target included (AWS requires every x-amz-* header to be signed).
 * With contentType "application/json" and no extra headers it signs exactly as storage/s3.ts signJsonRequest does (tested).
 */
export function signPost(i: SignedPost): Record<string, string> {
  const stamp = amzDate(i.now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${i.region}/${i.service}/aws4_request`;
  const payloadHash = sha256(i.body);
  const headers: Record<string, string> = { ...(i.extra ?? {}), "content-type": i.contentType, host: i.host, "x-amz-date": stamp };
  if (i.credentials.sessionToken) headers["x-amz-security-token"] = i.credentials.sessionToken;
  const names = Object.keys(headers).sort();
  const canonicalPath = "/" + i.path.split("/").slice(1).map((p) => encodeURIComponent(p)).join("/");
  const canonical = ["POST", canonicalPath, "", names.map((n) => `${n}:${headers[n]!.trim()}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + i.credentials.secretAccessKey, date), i.region), i.service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  const { host: _h, ...send } = headers;
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${i.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

// ---------- the adapter ----------

/** Transcribe's MediaFormat for each container the phone records. */
const MEDIA_FORMAT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4" };
/** Error types that mean "this site may not use Transcribe": reported as not set up, not as a failure. */
const NOT_ALLOWED = new Set(["AccessDeniedException", "UnrecognizedClientException", "InvalidSignatureException", "MissingAuthenticationTokenException"]);
const THROTTLED = new Set(["LimitExceededException", "ThrottlingException", "TooManyRequestsException"]);

/** The error type of an AWS JSON error answer ("com.amazonaws.transcribe#BadRequestException" → "BadRequestException"). */
function errorType(res: Response, body: unknown): string {
  const raw = (body && typeof body === "object" && typeof (body as Record<string, unknown>).__type === "string" ? (body as Record<string, string>).__type : null) ?? res.headers.get("x-amzn-errortype") ?? "";
  const t = raw.split("#").pop()?.split(":")[0]?.trim() ?? "";
  return /^[A-Za-z]{1,80}$/.test(t) ? t : res.status >= 500 ? "ServiceError" : "UnknownError";
}

interface JobAnswer {
  status: "QUEUED" | "IN_PROGRESS" | "FAILED" | "COMPLETED" | "OTHER";
  mediaUri: string | null;
  languageCode: string | null;
}

function jobOf(body: unknown): JobAnswer | null {
  const j = body && typeof body === "object" ? (body as Record<string, unknown>).TranscriptionJob : null;
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  const s = o.TranscriptionJobStatus;
  const status = s === "QUEUED" || s === "IN_PROGRESS" || s === "FAILED" || s === "COMPLETED" ? s : "OTHER";
  const media = o.Media && typeof o.Media === "object" ? (o.Media as Record<string, unknown>).MediaFileUri : null;
  const lang = typeof o.LanguageCode === "string" && /^[a-z]{2,3}-[A-Z]{2}$/.test(o.LanguageCode) ? o.LanguageCode : null;
  return { status, mediaUri: typeof media === "string" ? media : null, languageCode: lang };
}

/** The transcript text of Transcribe's output file (`results.transcripts[0].transcript`), or null when it is not that shape. */
export function transcriptOf(json: unknown): { text: string; language: string | null } | null {
  if (!json || typeof json !== "object") return null;
  const results = (json as Record<string, unknown>).results;
  if (!results || typeof results !== "object") return null;
  const list = (results as Record<string, unknown>).transcripts;
  if (!Array.isArray(list)) return null;
  const parts = list.map((t) => (t && typeof t === "object" ? (t as Record<string, unknown>).transcript : undefined));
  if (parts.some((p) => typeof p !== "string")) return null;
  const lang = (results as Record<string, unknown>).language_code;
  return { text: (parts as string[]).map((p) => p.trim()).filter((p) => p !== "").join(" "), language: typeof lang === "string" && /^[a-z]{2,3}-[A-Z]{2}$/.test(lang) ? lang : null };
}

/** The refusing adapter (Transcribe not switched on): every call is SpeechNotConfigured. */
function refusing(): AiSpeechPort {
  return {
    kind: "live",
    model: TRANSCRIBE_MODEL,
    transcribe: async () => {
      throw new SpeechNotConfigured(TRANSCRIBE_NOT_CONFIGURED);
    },
  };
}

export function createTranscribeSpeech(): AiSpeechPort;
export function createTranscribeSpeech(opts: TranscribeOptions): StoredSpeechPort;
export function createTranscribeSpeech(opts?: TranscribeOptions): AiSpeechPort | StoredSpeechPort {
  if (!opts) return refusing();
  const o = opts;
  const host = o.host ?? `transcribe.${o.region}.amazonaws.com`;
  const doFetch: FetchLike = o.fetch ?? ((url, init) => fetch(url, init));
  const now = o.now ?? systemNow;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxWaitMs = o.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const pollMs = o.pollMs && o.pollMs.length > 0 ? o.pollMs : DEFAULT_POLL_MS;
  const timeoutMs = o.timeoutMs ?? 15_000;
  const languages = o.languages ?? TRANSCRIBE_LANGUAGES;
  const creds = async (): Promise<S3Credentials> => (typeof o.credentials === "function" ? o.credentials() : o.credentials);

  /** One JSON 1.1 call. Answers the parsed body, or throws TranscribeError (SpeechNotConfigured when the role may not call it). */
  async function call(action: string, payload: Record<string, unknown>): Promise<unknown> {
    const body = JSON.stringify(payload);
    const headers = signPost({
      service: "transcribe",
      host,
      path: "/",
      body,
      region: o.region,
      credentials: await creds(),
      now: now(),
      contentType: "application/x-amz-json-1.1",
      extra: { "x-amz-target": `Transcribe.${action}` },
    });
    const res = await doFetch(`https://${host}/`, { method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text === "" ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (res.ok) return parsed;
    const type = errorType(res, parsed);
    if (NOT_ALLOWED.has(type) || res.status === 403) throw new SpeechNotConfigured(TRANSCRIBE_NOT_ALLOWED);
    throw new TranscribeError(action, type, res.status);
  }

  /** The bucket key of an s3:// URI on this bucket, or null. */
  const keyOf = (uri: string): string | null => {
    const prefix = `s3://${o.bucket}/`;
    return uri.startsWith(prefix) ? uri.slice(prefix.length) : null;
  };

  async function start(name: string, req: StoredSpeechRequest, format: string, outputKey: string): Promise<void> {
    try {
      await call("StartTranscriptionJob", {
        TranscriptionJobName: name,
        Media: { MediaFileUri: req.mediaUri },
        MediaFormat: format,
        IdentifyLanguage: true,
        LanguageOptions: [...languages],
        OutputBucketName: o.bucket,
        OutputKey: outputKey,
      });
    } catch (e) {
      // A job of this name exists: an earlier try started it before the Worker stopped. Poll that job (checked below).
      if (e instanceof TranscribeError && e.code === "ConflictException") return;
      throw e;
    }
  }

  /** Polls until the job completes or fails, within maxWaitMs. */
  async function wait(name: string, req: StoredSpeechRequest): Promise<JobAnswer> {
    let waited = 0;
    let errors = 0;
    for (let i = 0; ; i += 1) {
      let job: JobAnswer | null = null;
      try {
        job = jobOf(await call("GetTranscriptionJob", { TranscriptionJobName: name }));
        errors = 0;
        if (!job) throw new TranscribeError("GetTranscriptionJob", "InvalidAnswer");
        // The job must be the one for this recording (a name taken by anything else is never read).
        if (job.mediaUri !== req.mediaUri) throw new TranscribeError("GetTranscriptionJob", "OtherMedia");
        if (job.status === "COMPLETED") return job;
        if (job.status === "FAILED") throw new TranscribeError("transcription job", "JobFailed");
      } catch (e) {
        if (e instanceof SpeechNotConfigured) throw e;
        const retriable = e instanceof TranscribeError ? THROTTLED.has(e.code) || e.status >= 500 : !(e instanceof TranscribeTimeout);
        if (!retriable) throw e;
        errors += e instanceof TranscribeError && THROTTLED.has(e.code) ? 0 : 1;
        if (errors >= MAX_POLL_ERRORS) throw e;
      }
      const ms = pollMs[Math.min(i, pollMs.length - 1)]!;
      if (waited + ms > maxWaitMs) throw new TranscribeTimeout(waited);
      await sleep(ms);
      waited += ms;
    }
  }

  async function cleanUp(name: string, outputKey: string): Promise<void> {
    // Both are best effort: a transcript left behind is deleted by the bucket's raw/ rule within 7 days, and a finished job
    // holds no audio (Transcribe deletes its own copy; the job record keeps the media URI and the status).
    await call("DeleteTranscriptionJob", { TranscriptionJobName: name }).catch(() => undefined);
    await o.storage.delete(outputKey).catch(() => undefined);
  }

  return {
    kind: "live",
    model: TRANSCRIBE_MODEL,
    reads: "s3",
    // The bytes path is for ports that take the recording itself; this one reads it from S3, so a caller without S3 is refused.
    transcribe: async () => {
      throw new SpeechNotConfigured(TRANSCRIBE_NOT_CONFIGURED);
    },
    async transcribeStored(req) {
      assertNoJobTransaction("Amazon Transcribe");
      const key = keyOf(req.mediaUri);
      const raw = key === null ? null : parseRawKey(key);
      if (!raw || raw.workspaceId !== req.workspaceId || raw.purpose !== "voice_note") throw new TranscribeError("StartTranscriptionJob", "ForeignMedia");
      const format = MEDIA_FORMAT[req.mimeType];
      if (!format) throw new TranscribeError("StartTranscriptionJob", "MediaFormat");
      // Named after the recording, so a retry finds its job; the transcript sits next to the recording, under raw/.
      const name = `ap-voice-${raw.uploadId}`;
      const outputKey = `${key}.transcript.json`;
      try {
        await start(name, req, format, outputKey);
        const job = await wait(name, req);
        const bytes = await o.storage.get(outputKey, { maxBytes: MAX_TRANSCRIPT_BYTES });
        if (!bytes) throw new TranscribeError("transcript", "Missing");
        let json: unknown;
        try {
          json = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          throw new TranscribeError("transcript", "InvalidJson");
        }
        const t = transcriptOf(json);
        if (!t) throw new TranscribeError("transcript", "InvalidShape");
        return { text: t.text, language: t.language ?? job.languageCode };
      } finally {
        await cleanUp(name, outputKey);
      }
    },
  };
}
