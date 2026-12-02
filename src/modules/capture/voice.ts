// The capture_voice Worker job (original task 48; CR-01 task 50.3; AC-R3.3c, AC-R28.1b, AC-R28.6b, AC-R38.8). Pure: the
// database and the ports come in as deps (Postgres in src/modules/capture/voice-pg-store.ts).
// One synced capture with a voice note: the speech port (Amazon Transcribe when live, the Simulator in Sandbox_Mode) hears the
// recording; the AI_Gateway purpose `voice_transcribe` turns the transcript into a tidy note under its guard (only the
// transcript's own words; the Injection_Check, the schema and the secret and prompt scans as for every purpose); the note is
// stored on the capture (after any typed note) with *Simulated* when either step was a Simulator.
// The recording is deleted when the job ends, in a `finally`, whatever happened: a refusal, a provider error, a budget stop or a
// database error (AC-R28.6b). So a voice note is tried once; a failure is reported in words and never retried, because the
// recording is gone.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { GatewayError, runWithOrigin, type Gateway, type GatewayRecord } from "../../platform/ai-gateway/index.ts";
import { SpeechNotConfigured, type AiSpeechPort } from "../../platform/ports/index.ts";
import { AUDIO_MIME, type AudioType, type VoiceStatus } from "./voice-note.ts";

export const VOICE_TRANSCRIBE = "voice_transcribe";
/** The longest transcript passed on to `voice_transcribe`; 60 seconds of speech is far less. */
export const MAX_TRANSCRIPT_CHARS = 4000;
/** captures.note's limit (src/modules/capture/index.ts). */
const NOTE_LIMIT = 1000;

export interface StoredVoiceNote {
  id: string;
  /** Only "waiting" is turned into text; any other status means the job already ran. */
  voiceStatus: VoiceStatus | null;
  /** Null when the recording is already gone. */
  audio: Uint8Array | null;
  audioType: AudioType | null;
  /** The typed note, which the transcript follows. */
  note: string | null;
}

export interface VoiceOutcome {
  status: Exclude<VoiceStatus, "waiting">;
  /** The capture's note after the job: the typed note and the transcript, or the typed note alone. */
  note: string | null;
  /** True when the speech port or the text port that wrote the note was a Simulator (CR1-R14.1). */
  simulated: boolean;
  language: string | null;
  /** The transcript's length in characters, for the audit row (never the text). */
  characters: number;
}

export interface VoiceDeps {
  load(ws: string, id: string): Promise<StoredVoiceNote | null>;
  /** Late-bound: compose picks the port after the job deps are built. */
  speech: () => AiSpeechPort | undefined;
  /** False in production outside Sandbox_Mode: a Simulated transcript must never become a real visitor's note. */
  allowSimulator: boolean;
  gateway: Pick<Gateway, "run" | "runTagged">;
  /** Stores the outcome (note, status, Simulated label) and drops the recording, with one audit row, in one transaction. */
  save(ws: string, id: string, o: VoiceOutcome, ctx: WorkspaceContext): Promise<void>;
  /** Drops the recording. Runs in the job's `finally`, so it must be safe to run after save and on its own. */
  deleteAudio(ws: string, id: string): Promise<void>;
  /** The speech call's record (purpose, outcome, latency), as the Gateway records its own calls (AC-R28.8). */
  record?(r: GatewayRecord): Promise<void>;
  clockMs?(): number;
}

const REFUSED: ReadonlySet<string> = new Set(["injection_withheld", "schema", "evidence", "secret_leak", "prompt_leak", "guard"]);

/** The typed note, then the transcript, cut to the note's limit. */
export function joinNote(typed: string | null, transcript: string): string {
  const t = transcript.trim();
  const base = typed?.trim() ?? "";
  return (base === "" ? t : `${base}\n${t}`).slice(0, NOTE_LIMIT);
}

async function transcribe(deps: VoiceDeps, v: StoredVoiceNote & { audio: Uint8Array; audioType: AudioType }, ctx: WorkspaceContext): Promise<VoiceOutcome> {
  const keep = (status: VoiceOutcome["status"], simulated = false): VoiceOutcome => ({ status, note: v.note, simulated, language: null, characters: 0 });
  const port = deps.speech();
  if (!port || (port.kind === "simulator" && !deps.allowSimulator)) return keep("not_set_up");
  const clock = deps.clockMs ?? (() => 0);
  const started = clock();
  const model = port.model ?? (port.kind === "simulator" ? "simulator" : "unknown");
  const record = (outcome: GatewayRecord["outcome"], reason?: string) =>
    deps.record?.({ workspaceId: ctx.workspaceId, purpose: VOICE_TRANSCRIBE, outcome, ...(reason ? { reason } : {}), tokens: 0, costMicros: 0, latencyMs: clock() - started, model });
  let heard: { text: string; language: string | null };
  try {
    heard = await port.transcribe({ purpose: VOICE_TRANSCRIBE, audio: v.audio, mimeType: AUDIO_MIME[v.audioType] });
  } catch (e) {
    const notSetUp = e instanceof SpeechNotConfigured;
    await record("provider", notSetUp ? "speech to text is not set up" : "speech to text failed");
    return keep(notSetUp ? "not_set_up" : "failed");
  }
  await record("ok");
  const speechSimulated = port.kind === "simulator";
  const raw = typeof heard.text === "string" ? heard.text.trim().slice(0, MAX_TRANSCRIPT_CHARS) : "";
  if (raw === "") return keep("empty", speechSimulated);
  let out: { text: string; language: string };
  let textSimulated: boolean;
  try {
    ({ output: out, simulated: textSimulated } = await runWithOrigin<{ text: string; language: string }>(deps.gateway, VOICE_TRANSCRIBE, { sources: [{ id: "transcript", text: raw }] }, ctx));
  } catch (e) {
    if (e instanceof GatewayError) return keep(REFUSED.has(e.code) ? "refused" : "failed", speechSimulated);
    throw e;
  }
  const text = out.text.trim();
  const simulated = speechSimulated || textSimulated;
  if (text === "") return keep("empty", simulated);
  return { status: "done", note: joinNote(v.note, text), simulated, language: out.language, characters: text.length };
}

/**
 * Runs one capture's voice note. Returns the stored status, or "skipped" when there is nothing to do (no capture, or its voice
 * note already ran). The recording is deleted in the `finally` whatever happens, including an error thrown by `save`.
 */
export async function processVoiceNote(deps: VoiceDeps, ws: string, id: string, ctx: WorkspaceContext): Promise<VoiceOutcome["status"] | "skipped"> {
  const v = await deps.load(ws, id);
  if (!v || v.voiceStatus !== "waiting") {
    // Nothing to turn into text, but a recording left behind by an earlier run is still deleted.
    if (v?.audio) await deps.deleteAudio(ws, id);
    return "skipped";
  }
  try {
    const outcome = v.audio && v.audioType ? await transcribe(deps, { ...v, audio: v.audio, audioType: v.audioType }, ctx) : { status: "failed" as const, note: v.note, simulated: false, language: null, characters: 0 };
    await deps.save(ws, id, outcome, ctx);
    return outcome.status;
  } finally {
    await deps.deleteAudio(ws, id);
  }
}
