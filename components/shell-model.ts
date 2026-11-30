// Pure view-models for the shared shell components (task 10.2). No React, no I/O, so each state is unit tested.
// Every status carries a plain word, a tone and an icon name, so colour is never the only signal (AC-R34.6).

export type BadgeKind =
  | "needs_review"
  | "confirmed"
  | "merged"
  | "consent_valid"
  | "consent_withdrawn"
  | "no_basis"
  | "draft_waiting"
  | "handed_over";
export type Tone = "good" | "warn" | "bad" | "neutral";
export type IconName = "check" | "clock" | "alert" | "link" | "send" | "pause";

export interface BadgeView {
  kind: BadgeKind;
  word: string;
  tone: Tone;
  icon: IconName;
}

const BADGES: Record<BadgeKind, Omit<BadgeView, "kind">> = {
  needs_review: { word: "Needs review", tone: "warn", icon: "alert" },
  confirmed: { word: "Confirmed", tone: "good", icon: "check" },
  merged: { word: "Merged", tone: "neutral", icon: "link" },
  consent_valid: { word: "Consent valid", tone: "good", icon: "check" },
  consent_withdrawn: { word: "Consent withdrawn", tone: "bad", icon: "pause" },
  no_basis: { word: "No basis to contact", tone: "bad", icon: "pause" },
  draft_waiting: { word: "Draft waiting", tone: "warn", icon: "clock" },
  handed_over: { word: "Handed over", tone: "neutral", icon: "send" },
};

export const BADGE_KINDS = Object.keys(BADGES) as BadgeKind[];

export function statusBadge(kind: BadgeKind): BadgeView {
  return { kind, ...BADGES[kind] };
}

/** One plain sentence that opens a page (AC-R34.9). Blank or over-long input falls back to the given default. */
export const SUMMARY_MAX = 160;
export function summarySlot(sentence: string | null | undefined, fallback: string): string {
  const s = (sentence ?? "").replace(/\s+/g, " ").trim();
  return s === "" || s.length > SUMMARY_MAX ? fallback : s;
}

export const SKELETON_ROWS = 3;
export interface SkeletonView {
  rows: number;
  busy: true;
  label: string;
}
export function skeletonView(label = "Loading", rows = SKELETON_ROWS): SkeletonView {
  return { rows: Math.max(1, Math.min(Math.floor(rows) || SKELETON_ROWS, 10)), busy: true, label };
}

export type StateKind = "empty" | "error" | "offline" | "partial";
export interface StateView {
  kind: StateKind;
  title: string;
  message: string;
  /** Empty has exactly one button; error has Retry; offline has Retry; partial has none. */
  action: { label: string; href?: string } | null;
  /** Errors and offline interrupt (assertive); the rest are polite. */
  live: "polite" | "assertive";
  role: "status" | "alert";
}

export function emptyState(message: string, action: { label: string; href: string }): StateView {
  return { kind: "empty", title: "Nothing here yet", message, action, live: "polite", role: "status" };
}
export function errorState(message = "Something went wrong. Nothing was lost."): StateView {
  return { kind: "error", title: "That did not work", message, action: { label: "Try again" }, live: "assertive", role: "alert" };
}
export function offlineState(): StateView {
  return {
    kind: "offline",
    title: "You are offline",
    message: "Your changes are not saved yet. They will be sent when you are back online.",
    action: { label: "Try again" },
    live: "assertive",
    role: "alert",
  };
}
export function partialState(shown: number, missing: number): StateView {
  const word = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
  return {
    kind: "partial",
    title: "Some items are missing",
    message: `Showing ${word(shown)}. ${word(missing)} could not be loaded.`,
    action: null,
    live: "polite",
    role: "status",
  };
}

export const SIMULATED_LABEL = "Simulated";
export interface SimulatedView {
  label: string;
  description: string;
}
export function simulatedLabel(): SimulatedView {
  return { label: SIMULATED_LABEL, description: "This is sample content, not real data." };
}

export interface EvidenceView {
  /** The trigger is a real button, so hover, tap and keyboard all open it (AC-R34.11). */
  trigger: string;
  items: string[];
  empty: string | null;
}
export function evidencePopover(items: readonly string[]): EvidenceView {
  const clean = items.map((s) => s.trim()).filter((s) => s !== "");
  return { trigger: "Why?", items: clean, empty: clean.length === 0 ? "No evidence was recorded." : null };
}

export const LEGAL_BANNER = "Not legal advice. This tool helps you keep records. Check your own obligations with a qualified adviser.";
export function legalBanner(): { text: string; role: "note" } {
  return { text: LEGAL_BANNER, role: "note" };
}

export const MIN_TOUCH_PX = 44;
export function touchTarget(widthPx: number, heightPx: number): { ok: boolean; width: number; height: number } {
  return { ok: widthPx >= MIN_TOUCH_PX && heightPx >= MIN_TOUCH_PX, width: Math.max(widthPx, MIN_TOUCH_PX), height: Math.max(heightPx, MIN_TOUCH_PX) };
}

export interface LiveRegionView {
  role: "status" | "alert";
  ariaLive: "polite" | "assertive";
  text: string;
}
export function liveRegion(text: string, urgent = false): LiveRegionView {
  return { role: urgent ? "alert" : "status", ariaLive: urgent ? "assertive" : "polite", text };
}
