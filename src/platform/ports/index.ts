// Provider ports (AC-R28.1a, AC-R28.1b, AC-R28.2a, AC-R28.2b). In Sandbox_Mode every AI port is its Simulator;
// live adapters are used only where AI_MODE is live and the workspace is not sandbox.
import type { Config } from "../config/index.ts";
import { SimulatorStorage, SimulatorText, SimulatorVision } from "../simulators/index.ts";
import { SimulatorSpeech } from "../simulators/speech.ts";

export interface AiTextRequest {
  purpose: string;
  /** Trusted instructions. */
  system: string;
  /** Delimited data block holding any outside text. */
  data: string;
}
export interface AiTextResponse {
  output: unknown;
  tokens: number;
  /** The split of `tokens` the provider reported (CR-A01). Absent: the Gateway estimates the input and counts the rest as output. */
  inputTokens?: number;
  outputTokens?: number;
}
export interface AiTextPort {
  readonly kind: "simulator" | "live";
  /** The model that answers, for provenance (facts.ai_model, CR1-R35.3): a Bedrock model id, or "simulator". Absent reads as unknown. */
  readonly model?: string;
  generate(req: AiTextRequest): Promise<AiTextResponse>;
}

export interface AiVisionRequest {
  purpose: string;
  system: string;
  image: Uint8Array;
}
export interface AiVisionPort {
  readonly kind: "simulator" | "live";
  /** The model that answers, for the AI usage per model (CR-A01): a Bedrock model id, or "simulator". Absent reads as unknown. */
  readonly model?: string;
  read(req: AiVisionRequest): Promise<AiTextResponse>;
}

export interface AiSpeechRequest {
  /** The AI_Purpose the transcript is for: `voice_transcribe`. */
  purpose: string;
  /** The recording. A port never keeps it: the caller deletes its own copy when the job ends (AC-R28.6b). */
  audio: Uint8Array;
  /** The sniffed container: audio/webm, audio/ogg or audio/mp4. */
  mimeType: string;
}
export interface AiSpeechResponse {
  /** What was heard, as plain text (untrusted: it goes to `voice_transcribe` as a data block). */
  text: string;
  /** The language the port heard, as a BCP 47 code ("en", "hi", "en-IN"), or null when it does not say. */
  language: string | null;
}
/** Speech to text (AC-R28.1b). */
export interface AiSpeechPort {
  readonly kind: "simulator" | "live";
  /** The service that answers, for the AI call record: for example "amazon-transcribe", or "simulator". */
  readonly model?: string;
  transcribe(req: AiSpeechRequest): Promise<AiSpeechResponse>;
}

/** Thrown by a speech adapter that cannot run on this site: the voice note is then reported as not set up, not retried. */
export class SpeechNotConfigured extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "SpeechNotConfigured";
  }
}

/** Thrown by a StoragePort.get with maxBytes when the object is larger. Any adapter that honours maxBytes throws this class. */
export class S3ObjectTooLarge extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`S3 object is larger than ${maxBytes} bytes`);
    this.name = "S3ObjectTooLarge";
    this.maxBytes = maxBytes;
  }
}

export interface StoragePort {
  readonly kind: "simulator" | "s3";
  presignPut(key: string, contentType: string, expiresSeconds: number): Promise<string>;
  /** With maxBytes, the S3 adapter throws S3ObjectTooLarge instead of reading an oversize object. The simulator ignores it. */
  get(key: string, opts?: { maxBytes?: number }): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

export interface Ports {
  text: AiTextPort;
  vision: AiVisionPort;
  speech: AiSpeechPort;
  storage: StoragePort;
}

/** Live adapter factories. A factory is supplied only when its credentials exist (see composition.ts), so no API key check is needed here. */
export interface LiveAdapters {
  text?: () => AiTextPort;
  vision?: () => AiVisionPort;
  speech?: () => AiSpeechPort;
  storage?: () => StoragePort;
}

export function selectPorts(config: Config, live: LiveAdapters = {}): Ports {
  const aiLive = !config.get("SANDBOX_MODE") && config.get("AI_MODE") === "live";
  const storageLive = config.get("NODE_ENV") === "production" && !!config.get("S3_BUCKET");
  return {
    text: aiLive && live.text ? live.text() : new SimulatorText(),
    vision: aiLive && live.vision ? live.vision() : new SimulatorVision(),
    speech: aiLive && live.speech ? live.speech() : new SimulatorSpeech(),
    storage: storageLive && live.storage ? live.storage() : new SimulatorStorage(),
  };
}

/**
 * Whether Expo Mode can offer voice notes on this site (CR-01 task 50.3): only where the speech port that selectPorts picks
 * can answer. With live AI that is Amazon Transcribe, once TRANSCRIBE_ENABLED is on and configured (`liveSpeechReady`,
 * transcribeConfigured in src/platform/ai-live/transcribe.ts; CR2-R37.2, D8); with
 * the Simulator it is wherever a Simulator may answer: outside production, or in Sandbox_Mode (the Worker's allowSimulator).
 */
export function voiceNotesAvailable(config: Config, liveSpeechReady = false): boolean {
  const aiLive = !config.get("SANDBOX_MODE") && config.get("AI_MODE") === "live";
  if (aiLive) return liveSpeechReady;
  return config.get("NODE_ENV") !== "production" || config.get("SANDBOX_MODE");
}
