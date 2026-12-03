// Voice notes in Expo Mode (original task 48.2; CR-01 task 50.3; AC-R3.3c, AC-R28.6b, AC-R38.8, CR1-R44.2). Pure: no I/O and no
// Node built-ins, because the phone (components/expo-capture.tsx) and the capture sync (src/modules/capture/index.ts) share the
// limits, the format check and the words.
// The phone records up to 60 seconds with MediaRecorder and queues the recording with the capture. The sync stores it with the
// capture, the capture_voice Worker job (src/modules/capture/voice.ts) turns it into text through `voice_transcribe`, and the
// recording is deleted with the saved outcome, whatever it is; a job that throws keeps it for the retry until its final attempt
// (CR2-R12.4). A minor at a college fair gets no voice note (AC-R38.8).

import type { UploadRule } from "../../platform/storage/direct-upload.ts";

/** The longest voice note, in seconds (AC-R3.3c). The recorder stops itself here. */
export const MAX_VOICE_SECONDS = 60;
/** The largest recording the sync accepts. 60 seconds of Opus or AAC is well under 1 MB; the cap leaves room for any codec. */
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
/** The most recordings one phone keeps waiting to sync, all events together (the Offline_Queue's size cap for audio). */
export const MAX_QUEUED_AUDIO_BYTES = 40 * 1024 * 1024;

export type AudioType = "webm" | "ogg" | "mp4";

/**
 * The voice note rule for direct uploads (CR2-R37.1): the size limit and the types MediaRecorder writes (parameters such as
 * `;codecs=opus` are dropped before the check). The recording is still sniffed by its first bytes.
 */
export const VOICE_NOTE_UPLOAD: UploadRule = { purpose: "voice_note", maxBytes: MAX_AUDIO_BYTES, contentTypes: ["audio/webm", "audio/ogg", "audio/mp4"] };

/** MP4 brands that are audio or general MP4. HEIC and AVIF share the ftyp box and are refused here. */
const MP4_BRANDS = new Set(["M4A ", "M4B ", "mp41", "mp42", "isom", "iso2", "iso4", "iso5", "iso6", "dash", "3gp4", "3gp5", "3gp6"]);

/** The recording's container by its first bytes; the declared type is ignored, as for photos (AC-R29.3). */
export function sniffAudio(b: Uint8Array): AudioType | null {
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (b.length >= 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return "ogg";
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8] ?? 0, b[9] ?? 0, b[10] ?? 0, b[11] ?? 0);
    return MP4_BRANDS.has(brand) ? "mp4" : null;
  }
  return null;
}

/** The MIME type the speech port is told, by the sniffed container. */
export const AUDIO_MIME: Record<AudioType, string> = { webm: "audio/webm", ogg: "audio/ogg", mp4: "audio/mp4" };

/** What happened to a capture's voice note (captures.voice_status, migration 0033). */
export const VOICE_STATUSES = ["waiting", "done", "empty", "failed", "refused", "not_set_up"] as const;
export type VoiceStatus = (typeof VOICE_STATUSES)[number];

/** Plain words for each voice note outcome but "done" (whose words are the note itself). Every one says the recording is gone. */
export const VOICE_WORDS: Record<Exclude<VoiceStatus, "done">, string> = {
  waiting: "Voice note: being turned into text.",
  empty: "Voice note: no words could be made out. The recording was deleted.",
  failed: "Voice note: it could not be turned into text. The recording was deleted.",
  refused: "Voice note: it was refused because its text broke a safety check. Nothing from it was kept, and the recording was deleted.",
  not_set_up: "Voice note: voice notes cannot be turned into text on this site yet. The recording was deleted.",
};

export const voiceStatusOf = (v: unknown): VoiceStatus | null => (typeof v === "string" && (VOICE_STATUSES as readonly string[]).includes(v) ? (v as VoiceStatus) : null);
