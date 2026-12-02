// voice_transcribe output (original task 48.1; AC-R28.1b, AC-R28.4, AC-R28.6b). The speech port's transcript of one voice note
// arrives as one source; the model returns it as a tidy note of 1,000 characters or fewer, with its language. The guard keeps
// the note to the transcript's own words, so no fact can be added (PRD 11, steering prompts.md rule 3). Deleting the recording
// is the capture_voice job's part (src/modules/capture/voice.ts), in a `finally`.
import type { PurposeInput } from "../../src/platform/ai-gateway/index.ts";
import { defineSchema, str, strictObject } from "../../src/platform/ai-gateway/schema-kit.ts";

export const MAX_NOTE_CHARS = 1000;
/** A BCP 47 language tag of the simple kind: "en", "hi", "en-IN", "zh-Hant". */
const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;

export interface Output {
  text: string;
  language: string;
}

export const schema = defineSchema<Output>((value, fail) => {
  const o = strictObject(value, "output", ["text", "language"], [], fail);
  if (!o) return;
  str(o.text, "output.text", fail, MAX_NOTE_CHARS);
  if (typeof o.language !== "string" || !LANGUAGE.test(o.language)) fail("output.language must be a language code such as en or hi");
});

/** Words as letters and digits, lower case: "+91 99999-01101" gives "91", "99999" and "01101". */
export const wordsOf = (s: string): string[] => s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Every word of the note must be a word of the transcript: the note may drop and reorder words, never add one. */
export function guard(output: Output, input: PurposeInput): string | null {
  const heard = new Set(input.sources.flatMap((s) => wordsOf(s.text)));
  const words = wordsOf(output.text);
  for (let i = 0; i < words.length; i++) {
    if (!heard.has(words[i] as string)) return `note word ${i + 1} is not in the transcript`;
  }
  return null;
}
