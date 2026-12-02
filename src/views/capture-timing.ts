// Expo Mode capture timing (CR-01 tasks 40.1 and 40.2; CR1-R43.2, CR1-R43.3, OD-S = A). Pure and browser-safe: no node
// built-ins, so components/expo-capture.tsx imports it as well as the sync (src/modules/capture) and the recap.
// The phone sets started_at when the capture screen opens, or right after the previous save, and saved_at when it saves.
// The pair is kept only when both parse, saved_at is not before started_at, and they are at most 10 minutes apart; anything
// else (a clock jump, a screen left open over lunch, a forged value) is stored as no timing at all, never as a wrong number.

/** The longest capture the App believes: a longer gap means the screen sat open between visitors. */
export const MAX_CAPTURE_MS = 10 * 60 * 1000;
/** The button may promise "under 10 seconds" only when the measured median is below this. */
export const FAST_CAPTURE_SECONDS = 10;
/** The button label reads this many most recent captures (CR1-R43.2). */
export const LABEL_WINDOW = 20;

export const CAPTURE_LABEL_FAST = "Capture in under 10 seconds";
export const CAPTURE_LABEL_PLAIN = "Capture";

export interface CaptureTiming {
  startedAt: string;
  savedAt: string;
}

const instant = (v: unknown): number | null => {
  if (typeof v !== "string" || v.trim() === "" || v.length > 40) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

/** The checked pair as ISO strings, or null when either is missing or the pair is not plausible. */
export function validTiming(startedAt: unknown, savedAt: unknown): CaptureTiming | null {
  const start = instant(startedAt);
  const saved = instant(savedAt);
  if (start === null || saved === null) return null;
  if (saved < start || saved - start > MAX_CAPTURE_MS) return null;
  return { startedAt: new Date(start).toISOString(), savedAt: new Date(saved).toISOString() };
}

/** Seconds from start to save for a valid pair, else null. */
export function captureSeconds(startedAt: unknown, savedAt: unknown): number | null {
  const t = validTiming(startedAt, savedAt);
  return t ? (Date.parse(t.savedAt) - Date.parse(t.startedAt)) / 1000 : null;
}

/** The median of the finite, non-negative values; null for none. */
export function median(values: readonly number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/**
 * The capture button's words (CR1-R43.2). The phone's own last 20 timed captures decide when it has any; a phone with none yet
 * uses the workspace's last 20 (computed on the server). "Capture in under 10 seconds" only when that median is under 10 s.
 */
export function captureButtonLabel(deviceSeconds: readonly number[], workspaceMedianSeconds: number | null): string {
  const own = median(deviceSeconds.slice(-LABEL_WINDOW));
  const m = own ?? (workspaceMedianSeconds !== null && Number.isFinite(workspaceMedianSeconds) ? workspaceMedianSeconds : null);
  return m !== null && m < FAST_CAPTURE_SECONDS ? CAPTURE_LABEL_FAST : CAPTURE_LABEL_PLAIN;
}

/** Reads the phone's stored list (localStorage text). Anything malformed reads as no history. */
export function parseDeviceTimings(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= MAX_CAPTURE_MS / 1000).slice(-LABEL_WINDOW);
  } catch {
    return [];
  }
}

/** Adds one capture's seconds and keeps the last 20. A null (no valid timing) leaves the list as it was. */
export function pushDeviceTiming(list: readonly number[], seconds: number | null): number[] {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return [...list];
  return [...list, Math.round(seconds * 10) / 10].slice(-LABEL_WINDOW);
}
