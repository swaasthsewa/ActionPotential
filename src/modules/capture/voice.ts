// The capture_voice Worker job (original task 48; CR-01 task 50.3; AC-R3.3c, AC-R28.1b, AC-R28.6b, AC-R38.8). Pure: the
// database and the ports come in as deps (Postgres in src/modules/capture/voice-pg-store.ts).
// One synced capture with a voice note: the speech port (Amazon Transcribe when live, the Simulator in Sandbox_Mode) hears the
// recording; the AI_Gateway purpose `voice_transcribe` turns the transcript into a tidy note under its guard (only the
// transcript's own words; the Injection_Check, the schema and the secret and prompt scans as for every purpose); the note is
// stored on the capture (after any typed note) with *Simulated* when either step was a Simulator.
// CR-02 W1-E4 (CR2-R12.4): the recording is deleted only with the saved outcome. `save` stores the note and status and drops
// the recording in one statement, so both commit together. A refusal, an empty transcript or a speech failure is an outcome
// like any other (stored in words, recording dropped). When something throws instead (saving fails, or the Gateway or its
// budget store breaks), the recording stays and the error reaches the Worker, which retries the job with backoff, up to the
// queue's attempt ceiling. On the final attempt the recording is deleted and the voice note is marked failed, so no recording
// outlives its last try (AC-R28.6b). `guard` keeps the store usable after a failed step (a savepoint in Postgres).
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
  /**
   * Drops the recording; a voice note still waiting is marked failed. Called for a recording left behind by an earlier run, and
   * on the final attempt after a failure (`gaveUp` set, so the store can write an audit row). Safe to run on its own.
   */
  deleteAudio(ws: string, id: string, gaveUp?: { attempts: number; ctx: WorkspaceContext }): Promise<void>;
  /**
   * Runs one try so that its failure leaves the store usable for deleteAudio (Postgres: a savepoint, rolled back on a throw).
   * Absent: the try runs as it is.
   */
  guard?<T>(ws: string, run: () => Promise<T>): Promise<T>;
  /**
   * CR-02 W3-L1 (CR2-R36.1): runs the speech and AI calls as one job step, with no transaction open, and keeps the outcome on
   * the job row, so a retry after a failed save saves the same outcome without calling either again. Absent: called directly.
   */
  step?<T>(name: string, fn: () => Promise<T>): Promise<T>;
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

/** Which try of the job this is. `final` is true on the queue's last attempt, when a failure gives up instead of retrying. */
export interface VoiceAttempt {
  attempts: number;
  final: boolean;
}

/** A caller with no queue (a script, a test) gets one try, as before CR-02. */
const ONE_TRY: VoiceAttempt = { attempts: 1, final: true };

/** The attempt of a claimed job: its count so far against the queue's ceiling. */
export function voiceAttempt(attempts: number, maxAttempts: number): VoiceAttempt {
  return { attempts, final: attempts >= maxAttempts };
}

/**
 * Runs one capture's voice note. Returns the stored status, or "skipped" when there is nothing to do (no capture, or its voice
 * note already ran). The recording goes only with the saved outcome (CR2-R12.4). When a step throws, the recording stays and the
 * error is thrown again for the Worker to retry; on the final attempt the recording is deleted instead and "failed" is returned,
 * so the deletion commits with the job.
 */
export async function processVoiceNote(deps: VoiceDeps, ws: string, id: string, ctx: WorkspaceContext, attempt: VoiceAttempt = ONE_TRY): Promise<VoiceOutcome["status"] | "skipped"> {
  const v = await deps.load(ws, id);
  if (!v || v.voiceStatus !== "waiting") {
    // Nothing to turn into text, but a recording left behind by an earlier run is still deleted.
    if (v?.audio) await deps.deleteAudio(ws, id);
    return "skipped";
  }
  const once = async (): Promise<VoiceOutcome["status"]> => {
    let outcome: VoiceOutcome;
    if (v.audio && v.audioType) {
      const recorded = { ...v, audio: v.audio, audioType: v.audioType };
      const read = () => transcribe(deps, recorded, ctx);
      outcome = await (deps.step ? deps.step("transcribe", read) : read());
    } else outcome = { status: "failed", note: v.note, simulated: false, language: null, characters: 0 };
    // The outcome and the recording's deletion are one write: the recording is never gone without its saved outcome.
    await deps.save(ws, id, outcome, ctx);
    return outcome.status;
  };
  try {
    return await (deps.guard ? deps.guard(ws, once) : once());
  } catch (e) {
    // Not the last try: keep the recording and let the Worker retry the job with backoff.
    if (!attempt.final) throw e;
    await deps.deleteAudio(ws, id, { attempts: attempt.attempts, ctx });
    return "failed";
  }
}
