// Live smoke test for Amazon Transcribe (CR-02 W3-E10, CR2-R37.2, decision D8). Not part of `npm test`: it calls real AWS, so
// the owner runs it once on the host (or anywhere with the host role's permissions) after granting the IAM actions, and before
// setting TRANSCRIBE_ENABLED=true.
//
// What it does: uploads one short recording under raw/<workspace>/voice_note/<id> in the upload bucket, runs it through the
// live adapter exactly as the capture_voice job does (start, bounded polling, transcript read, clean-up), prints the transcript
// and the language, then deletes the recording and checks that neither the recording nor the transcript object is left.
//
// Run (Node 22, from the repo root):
//   AWS_REGION=ap-south-1 AP_SMOKE_BUCKET=<the stack's BucketName> AP_SMOKE_AUDIO=./my-note.webm \
//   AP_CREDENTIALS_SOURCE=ec2 node --experimental-strip-types tests/smoke/transcribe-live.ts
// Credentials: the EC2 instance role with AP_CREDENTIALS_SOURCE=ec2 (on the host), or AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
// and AWS_SESSION_TOKEN for a role with the same permissions. AP_SMOKE_AUDIO is a recording you made (webm, ogg or mp4, up to
// 5 MB); use your own voice and synthetic words only, no visitor's details. Without these variables it prints this help and
// exits 2 (not run).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createS3Storage, ec2InstanceRoleCredentials, type CredentialSource } from "../../src/platform/storage/s3.ts";
import { rawKey } from "../../src/platform/storage/raw-keys.ts";
import { createTranscribeSpeech } from "../../src/platform/ai-live/transcribe.ts";
import { sniffAudio, AUDIO_MIME, MAX_AUDIO_BYTES } from "../../src/modules/capture/voice-note.ts";

const env = process.env;
const region = env.AWS_REGION;
const bucket = env.AP_SMOKE_BUCKET;
const audioPath = env.AP_SMOKE_AUDIO;

function credentials(): CredentialSource | null {
  if (env.AP_CREDENTIALS_SOURCE === "ec2") return ec2InstanceRoleCredentials();
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    return { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}) };
  }
  return null;
}

async function main(): Promise<number> {
  const creds = credentials();
  if (!region || !bucket || !audioPath || !creds) {
    console.log("Not run: set AWS_REGION, AP_SMOKE_BUCKET, AP_SMOKE_AUDIO and credentials (see the top of tests/smoke/transcribe-live.ts).");
    return 2;
  }
  const bytes = new Uint8Array(readFileSync(audioPath));
  const kind = sniffAudio(bytes);
  if (!kind || bytes.length > MAX_AUDIO_BYTES) {
    console.log("AP_SMOKE_AUDIO must be a webm, ogg or mp4 recording of at most 5 MB.");
    return 1;
  }
  const storage = createS3Storage({ region, bucket, credentials: creds });
  // A workspace id of its own: nothing of a real workspace is touched.
  const ws = randomUUID();
  const key = rawKey(ws, "voice_note", randomUUID());
  const port = createTranscribeSpeech({ region, bucket, credentials: creds, storage });
  await storage.put(key, bytes, AUDIO_MIME[kind]);
  console.log(`Uploaded the recording (${bytes.length} bytes). Starting Amazon Transcribe.`);
  let code = 0;
  try {
    const heard = await port.transcribeStored({ purpose: "voice_transcribe", workspaceId: ws, mediaUri: storage.uri(key), mimeType: AUDIO_MIME[kind] });
    console.log(`Transcript (${heard.language ?? "language not given"}): ${heard.text}`);
  } catch (e) {
    code = 1;
    console.log(`Amazon Transcribe failed: ${e instanceof Error ? `${e.name}: ${e.message}` : "unknown error"}`);
  } finally {
    await storage.delete(key);
  }
  const left = [(await storage.head(key)) ? "the recording" : null, (await storage.head(`${key}.transcript.json`)) ? "the transcript" : null].filter(Boolean);
  if (left.length > 0) {
    code = 1;
    console.log(`Left in the bucket: ${left.join(" and ")}. The raw/ rule deletes it within 7 days.`);
  } else console.log("Nothing of the voice note is left in the bucket.");
  return code;
}

process.exit(await main());
