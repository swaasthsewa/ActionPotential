// Speech Simulator (AC-R28.1b, AC-R28.2a; CR-01 task 50.3): the stand-in for speech to text in Sandbox_Mode, local development
// and tests. No network and no model. It answers with one of a few fixed booth notes, picked by the recording's SHA-256, so the
// same recording always gives the same transcript; a fixture (keyed by purpose) overrides it in tests. The App labels every
// note made from it *Simulated* (captures.note_simulated). The recording is only hashed, never kept.
import { createHash } from "node:crypto";
import type { AiSpeechPort, AiSpeechRequest, AiSpeechResponse } from "../ports/index.ts";
import { sourcesOf } from "./extract-rules.ts";

/** Synthetic booth notes, as a speech service might hear them (filler words left in for voice_transcribe to clean). */
export const SIMULATED_TRANSCRIPTS: readonly string[] = [
  "um so they asked for the price list for forty classroom projectors and uh a demo next week",
  "she wants a quote for school diaries before the new term and prefers email",
  "interested in the bulk offer on notebooks uh call back after the fair",
  "asked whether we deliver to Pune and how long delivery takes",
];

export function simulatedTranscript(audio: Uint8Array): string {
  const h = createHash("sha256").update(audio).digest();
  return SIMULATED_TRANSCRIPTS[(h[0] ?? 0) % SIMULATED_TRANSCRIPTS.length] ?? "";
}

export class SimulatorSpeech implements AiSpeechPort {
  readonly kind = "simulator" as const;
  /** For the AI call record: no model was called. */
  readonly model = "simulator";
  private readonly fixtures: Record<string, AiSpeechResponse>;
  constructor(fixtures: Record<string, AiSpeechResponse> = {}) {
    this.fixtures = fixtures;
  }
  async transcribe(req: AiSpeechRequest): Promise<AiSpeechResponse> {
    const fixed = this.fixtures[req.purpose];
    if (fixed) return { ...fixed };
    return { text: req.audio.length === 0 ? "" : simulatedTranscript(req.audio), language: "en" };
  }
}

/** Filler words a speech service writes down and a note leaves out. */
const FILLERS = /\b(?:um+|uh+|erm*|hmm+|ah+)\b[,.]?\s*/gi;
/** The note's limit (prompts/voice_transcribe/schema.ts). */
const NOTE_CHARS = 1000;

/**
 * The text Simulator's `voice_transcribe` answer (SimulatorText): the transcript in the data block as a tidy note, using only
 * its own words. Filler words go, white space is collapsed, the first letter is a capital and the note ends with a full stop.
 */
export function simulateVoiceNote(data: string): { text: string; language: string } {
  const raw = sourcesOf(data).map((s) => s.text).join(" ");
  let t = raw.replace(FILLERS, " ").replace(/\s+/g, " ").trim();
  if (t.length > NOTE_CHARS - 1) t = t.slice(0, NOTE_CHARS - 1).replace(/\s+\S*$/, "");
  if (t === "") return { text: "", language: "en" };
  t = t.charAt(0).toUpperCase() + t.slice(1);
  if (!/[.?!]$/.test(t)) t += ".";
  return { text: t, language: "en" };
}
