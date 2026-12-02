// Expo Mode capture modes (CR-01 tasks 50.1 to 50.3; CR1-R44.1, CR1-R44.2; original tasks 47 and 48; AC-R3.3c, AC-R3.6,
// AC-R38.8). Pure: no I/O, no React, no browser APIs. components/expo-capture.tsx renders it.
// Step 1 offers three modes:
//   * Card photo: the photo of a business card is read (as before);
//   * Badge QR: a photo of the visitor's badge; its QR code is read on the phone, and a vCard or MECARD gives the details with
//     no photo sent and no AI call. A code with only a link or text, or no code found, falls back to reading the photo;
//   * Voice note: the card photo plus a voice note of up to 60 seconds in place of the typed note.
// A mode that cannot run here is disabled with its reason: "Coming soon" with the device's reason (no MediaRecorder or
// microphone API, no way to read a QR code), or the site's (speech to text not set up). A minor at a college fair gets no voice
// note: the chip is disabled with "Voice notes are not offered for under-18 visitors." (AC-R38.8).
import { MAX_AUDIO_BYTES, MAX_QUEUED_AUDIO_BYTES, MAX_VOICE_SECONDS } from "../modules/capture/voice-note.ts";

export const CAPTURE_MODES = ["card_photo", "badge_qr", "voice_note"] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

export const MODE_LABELS: Record<CaptureMode, string> = { card_photo: "Card photo", badge_qr: "Badge QR", voice_note: "Voice note" };

/** What this phone's browser can do, read once on the page (never on the server). */
export interface DeviceSupport {
  /** MediaRecorder and navigator.mediaDevices.getUserMedia exist. */
  recorder: boolean;
  /** createImageBitmap and a 2D canvas exist, or BarcodeDetector does: a QR code can be read from a photo. */
  qr: boolean;
}

export const COMING_SOON = "Coming soon";
export const NOT_OFFERED = "Not offered";
export const VOICE_MINOR_REASON = "Voice notes are not offered for under-18 visitors.";
export const VOICE_NO_RECORDER = "This browser cannot record audio, so voice notes cannot be made on this phone.";
export const VOICE_NOT_SET_UP = "Voice notes cannot be turned into text on this site yet.";
export const BADGE_NO_READER = "This browser cannot read QR codes from a photo.";

export interface ModeChip {
  id: CaptureMode;
  label: string;
  /** False: the chip is disabled, with `note` in it and `reason` under the chips. */
  ready: boolean;
  pressed: boolean;
  /** The short word inside a disabled chip. */
  note: string | null;
  /** The full reason a chip is disabled, shown under the chips and linked to the chip. */
  reason: string | null;
}

export interface ModeInput {
  selected: CaptureMode;
  /** The age answer at a college fair is "Under 18". */
  minor: boolean;
  /** Null until the page has read the browser (first render on the server and before hydration): every mode reads as ready. */
  support: DeviceSupport | null;
  /** The site can turn voice notes into text (voiceNotesAvailable in src/platform/ports/index.ts). */
  voiceOffered: boolean;
}

function blocked(m: CaptureMode, i: ModeInput): { note: string; reason: string } | null {
  if (m === "badge_qr" && i.support && !i.support.qr) return { note: COMING_SOON, reason: BADGE_NO_READER };
  if (m === "voice_note") {
    if (i.minor) return { note: NOT_OFFERED, reason: VOICE_MINOR_REASON };
    if (!i.voiceOffered) return { note: COMING_SOON, reason: VOICE_NOT_SET_UP };
    if (i.support && !i.support.recorder) return { note: COMING_SOON, reason: VOICE_NO_RECORDER };
  }
  return null;
}

/** The mode in use: the selected one when it can run, otherwise Card photo, which always can. */
export function activeMode(i: ModeInput): CaptureMode {
  return blocked(i.selected, i) ? "card_photo" : i.selected;
}

export function modeChips(i: ModeInput): ModeChip[] {
  const active = activeMode(i);
  return CAPTURE_MODES.map((id) => {
    const b = blocked(id, i);
    return { id, label: MODE_LABELS[id], ready: b === null, pressed: b === null && id === active, note: b?.note ?? null, reason: b?.reason ?? null };
  });
}

// ---------- the hint under the capture button ----------

export interface HintInput {
  mode: CaptureMode;
  askAge: boolean;
  tag: string | null;
  /** The chosen tag's label ("Hot"), when a tag is chosen. */
  tagLabel: string | null;
  /** A photo is ready, or a badge QR was read. */
  shot: "photo" | "badge" | null;
  adult: boolean | null;
  recording: boolean;
  ageQuestion: string;
  ageLabels: { adult: string; minor: string };
}

/** What to do next, in one sentence. Card photo keeps the words it had before the modes (task 21.2, CR-01 task 44.1). */
export function captureHint(i: HintInput): string {
  if (i.recording) return "Recording. Stop the recording first, then take the photo or tap a tag.";
  const shotWord = i.mode === "badge_qr" ? "the badge photo" : "the photo";
  if (i.askAge) {
    const missing = [i.tag ? null : "Hot, Warm or Cold", i.adult === null ? `${i.ageLabels.adult} or ${i.ageLabels.minor}` : null, i.shot ? null : shotWord].filter((x): x is string => x !== null);
    if (missing.length === 3) return `Ask "${i.ageQuestion}", choose Hot, Warm or Cold and take ${shotWord}, in any order. The third tap saves.`;
    return `Now ${missing.length === 1 ? "tap" : "choose"} ${missing.join(" and ")}${missing.length === 1 ? " and it saves at once." : "."}`;
  }
  if (i.mode === "badge_qr") {
    if (i.shot === "badge") return "Badge QR read. Tap Hot, Warm or Cold to save it.";
    if (i.shot === "photo") return "Photo ready. Tap Hot, Warm or Cold to save it.";
    if (i.tag) return `${i.tagLabel ?? "A tag"} is chosen. Photograph the badge QR and it saves at once.`;
    return "Choose Hot, Warm or Cold, then photograph the QR code on the visitor's badge. Or photograph it first.";
  }
  if (i.shot) return "Photo ready. Tap Hot, Warm or Cold to save it.";
  if (i.tag) return `${i.tagLabel ?? "A tag"} is chosen. Take the photo and it saves at once.`;
  return i.mode === "voice_note"
    ? "Record the voice note first if you want one, then choose Hot, Warm or Cold and take the photo."
    : "Choose Hot, Warm or Cold, then take the photo. Or take the photo first.";
}

/** The capture button's words for the mode, once there is no shot yet. `base` is the timing label (captureButtonLabel). */
export function shutterLabel(mode: CaptureMode, shot: "photo" | "badge" | null, base: string): string {
  if (shot === "photo") return "Retake the photo";
  if (shot === "badge") return "Scan another badge";
  return mode === "badge_qr" ? "Photograph the badge QR" : base;
}

// ---------- voice notes ----------

/** "0:58 left", the visible countdown while recording. */
export function countdownText(secondsLeft: number): string {
  const s = Math.max(0, Math.min(MAX_VOICE_SECONDS, Math.ceil(Number.isFinite(secondsLeft) ? secondsLeft : 0)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left`;
}

/** Seconds left from the milliseconds recorded so far. */
export const secondsLeft = (elapsedMs: number): number => Math.max(0, MAX_VOICE_SECONDS - Math.floor(Math.max(0, elapsedMs) / 1000));

/** A recorded length in words: "2 seconds", "1 second". */
export function secondsText(ms: number): string {
  const s = Math.max(1, Math.min(MAX_VOICE_SECONDS, Math.round(Math.max(0, ms) / 1000)));
  return `${s} ${s === 1 ? "second" : "seconds"}`;
}

export const MIC_BLOCKED = "The microphone is blocked for this site, so no voice note can be recorded. Allow the microphone for this site in the browser's settings, or type a note instead.";
export const MIC_MISSING = "No microphone was found on this phone, so no voice note can be recorded. Type a note instead.";
export const MIC_BUSY = "The microphone is in use by another app, so no voice note can be recorded. Close that app and try again.";
export const MIC_FAILED = "The voice note could not be recorded. Try again, or type a note instead.";
export const VOICE_TOO_LARGE = "This voice note is over 5 MB, so it cannot be sent. Record a shorter one.";
export const VOICE_QUEUE_FULL = "This phone already holds 40 MB of voice notes waiting to sync. Sync them first, then record again.";

/** The plain refusal for a getUserMedia error, by its DOMException name. */
export function micRefusal(errorName: string): string {
  if (errorName === "NotAllowedError" || errorName === "SecurityError" || errorName === "PermissionDeniedError") return MIC_BLOCKED;
  if (errorName === "NotFoundError" || errorName === "OverconstrainedError" || errorName === "DevicesNotFoundError") return MIC_MISSING;
  if (errorName === "NotReadableError" || errorName === "AbortError" || errorName === "TrackStartError") return MIC_BUSY;
  return MIC_FAILED;
}

/** Whether a new recording may join the Offline_Queue: under 5 MB itself, and under the phone's 40 MB for all waiting notes. */
export function audioFits(queuedBytes: number, newBytes: number): { ok: true } | { ok: false; message: string } {
  if (newBytes <= 0) return { ok: false, message: MIC_FAILED };
  if (newBytes > MAX_AUDIO_BYTES) return { ok: false, message: VOICE_TOO_LARGE };
  if (queuedBytes + newBytes > MAX_QUEUED_AUDIO_BYTES) return { ok: false, message: VOICE_QUEUE_FULL };
  return { ok: true };
}

/** The recorder's format: the first one the browser can record that the sync accepts (WebM, Ogg or MP4), or null for its default. */
export function recorderMime(isTypeSupported: (t: string) => boolean): string | null {
  for (const t of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"]) {
    try {
      if (isTypeSupported(t)) return t;
    } catch {
      // A browser that throws for an unknown type simply does not support it.
    }
  }
  return null;
}

/** The file name the recording is sent under (the server sniffs the bytes and ignores it). */
export function audioFileName(mime: string): string {
  if (/ogg/i.test(mime)) return "voice.ogg";
  if (/mp4|aac|m4a/i.test(mime)) return "voice.m4a";
  return "voice.webm";
}

/** The biggest side a photo is drawn at for the QR reader: big enough for a badge code, small enough to read fast. */
export const QR_MAX_SIDE = 1600;

export function qrCanvasSize(width: number, height: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, QR_MAX_SIDE / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}
