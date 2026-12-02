// Live AiSpeechPort for AI_MODE=live (AC-R28.1b; CR-01 task 50.3): Amazon Transcribe, the AWS-native speech to text.
// NOT SET UP: it refuses every call with SpeechNotConfigured, which the capture_voice job reports as "voice notes cannot be
// turned into text on this site yet" (and deletes the recording, as every outcome does).
// Why: Amazon Transcribe's batch API takes its audio from an S3 object and answers through an asynchronous job that must be
// started, polled and cleaned up (StartTranscriptionJob, GetTranscriptionJob, DeleteTranscriptionJob), and its streaming API
// needs HTTP/2 event streams. This App reaches AWS by signing requests itself (src/platform/storage/s3.ts, bedrock.ts) and has
// no AWS SDK in its lock file; its S3 adapter has no PUT. A real adapter needs an upload, a job poller, a second S3 delete and
// an IAM grant, which cannot be tested here. Until then the Simulator is what demos use, and Expo Mode does not offer voice
// notes where only this adapter would answer (voiceNotesAvailable in src/platform/ports/index.ts). See docs/decisions.md.
import { SpeechNotConfigured, type AiSpeechPort } from "../ports/index.ts";

export const TRANSCRIBE_MODEL = "amazon-transcribe";
export const TRANSCRIBE_NOT_CONFIGURED = "Amazon Transcribe is not set up for this site: it needs an S3 upload and an asynchronous transcription job, which this App does not run yet.";

export function createTranscribeSpeech(): AiSpeechPort {
  return {
    kind: "live",
    model: TRANSCRIBE_MODEL,
    transcribe: async () => {
      throw new SpeechNotConfigured(TRANSCRIBE_NOT_CONFIGURED);
    },
  };
}
