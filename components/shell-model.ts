// Pure view-models for the shared shell components (task 10.2). No React, no I/O, so each state is unit tested.
// Every status carries a plain word, a tone and an icon name, so colour is never the only signal (AC-R34.6).
import type { IconName } from "./icons/paths.ts";

export type { IconName };

/**
 * Every status the pages show (CR1-R12.1, AC-R34.12). The words are the ones the pages already used, so a status reads the same
 * with or without the badge styling.
 */
export type BadgeKind =
  | "needs_review"
  | "confirmed"
  | "merged"
  | "consent_valid"
  | "consent_withdrawn"
  | "no_basis"
  | "draft_waiting"
  | "handed_over"
  // Approvals
  | "approval_waiting"
  | "approved"
  | "blocked"
  // Approval Desk after hand-over: a skipped Draft and the Outcome recorded on a handed-over one (CR1-R32.2)
  | "draft_skipped"
  | "outcome_sent"
  | "outcome_replied"
  | "outcome_clear_no"
  | "outcome_won"
  | "outcome_lost"
  // Imports
  | "import_needs_answer"
  | "import_not_imported"
  | "import_pending"
  | "import_in_progress"
  | "import_finished"
  | "import_finished_problems"
  | "import_stopped"
  | "import_unknown"
  | "overdue"
  // Review
  | "fact_trusted"
  | "held_back"
  | "unreadable"
  | "possible_duplicate"
  // People and Pipeline
  | "agreed_follow_ups"
  | "no_basis_yet"
  | "withdrew"
  | "details_erased"
  // Pipeline board deal cards (D2): a protected person's consent state, in the design's words
  | "blocked_withdrawn"
  | "minor_guardian"
  // Revival
  | "stalled"
  // Admin (CR1-R51.2): an MCP key on the Integrations tab, the latest checkpoint's signature on the Data and privacy tab
  | "key_active"
  | "key_revoked"
  | "signature_valid"
  | "signature_invalid";

export type Tone = "good" | "warn" | "bad" | "neutral" | "simulated";
/** The pill tints of Addendum 15.3 (styles/components.css: .pill.coral, .pill.leaf, ...). */
export type PillTint = "coral" | "leaf" | "sun" | "glass" | "plum" | "solid";

/** Each tone has its own tint, so the tone always shows as the same colour. */
export const TONE_TINTS: Record<Tone, PillTint> = { good: "leaf", warn: "sun", bad: "coral", neutral: "glass", simulated: "plum" };

export interface BadgeView {
  kind: BadgeKind;
  word: string;
  tone: Tone;
  tint: PillTint;
  icon: IconName;
  /** The classes of the badge element: the pill, its tint and the badge layout. */
  className: string;
}

const BADGES: Record<BadgeKind, { word: string; tone: Tone; icon: IconName }> = {
  needs_review: { word: "Needs review", tone: "warn", icon: "alert" },
  confirmed: { word: "Confirmed", tone: "good", icon: "ok" },
  merged: { word: "Merged", tone: "neutral", icon: "info" },
  consent_valid: { word: "Consent valid", tone: "good", icon: "ok" },
  consent_withdrawn: { word: "Consent withdrawn", tone: "bad", icon: "blocked" },
  no_basis: { word: "No basis to contact", tone: "bad", icon: "blocked" },
  draft_waiting: { word: "Draft waiting", tone: "warn", icon: "waiting" },
  // Leaf on the Approval Desk (Addendum 15.14 D4): the hand-over is done and the outcome strip is open.
  handed_over: { word: "Handed over", tone: "good", icon: "ok" },

  approval_waiting: { word: "Waiting for you", tone: "warn", icon: "waiting" },
  approved: { word: "Approved", tone: "good", icon: "ok" },
  blocked: { word: "Blocked", tone: "bad", icon: "blocked" },
  // D4 shows a skipped Draft in plum. Plum is the tint of the "simulated" tone (TONE_TINTS gives each tone its own tint), so
  // the skip borrows that tone for its colour; its word and icon say what happened.
  draft_skipped: { word: "Skipped", tone: "simulated", icon: "info" },
  outcome_sent: { word: "Sent", tone: "neutral", icon: "waiting" },
  outcome_replied: { word: "Reply recorded", tone: "good", icon: "ok" },
  outcome_clear_no: { word: "Clear no", tone: "bad", icon: "blocked" },
  outcome_won: { word: "Won", tone: "good", icon: "ok" },
  outcome_lost: { word: "Lost", tone: "neutral", icon: "info" },

  import_needs_answer: { word: "Needs your answer", tone: "warn", icon: "alert" },
  import_not_imported: { word: "Not imported", tone: "bad", icon: "blocked" },
  import_pending: { word: "Waiting to start", tone: "neutral", icon: "waiting" },
  import_in_progress: { word: "In progress", tone: "neutral", icon: "waiting" },
  import_finished: { word: "Finished", tone: "good", icon: "ok" },
  import_finished_problems: { word: "Finished with problems", tone: "warn", icon: "alert" },
  import_stopped: { word: "Stopped", tone: "bad", icon: "blocked" },
  import_unknown: { word: "Status unknown", tone: "warn", icon: "info" },
  overdue: { word: "Overdue", tone: "bad", icon: "alert" },

  fact_trusted: { word: "Treated as true", tone: "good", icon: "ok" },
  held_back: { word: "Held back", tone: "bad", icon: "blocked" },
  unreadable: { word: "Could not be read", tone: "warn", icon: "alert" },
  possible_duplicate: { word: "Possible duplicate", tone: "neutral", icon: "info" },

  agreed_follow_ups: { word: "Agreed to follow-ups", tone: "good", icon: "ok" },
  no_basis_yet: { word: "No basis to contact yet", tone: "warn", icon: "alert" },
  withdrew: { word: "Withdrew", tone: "bad", icon: "blocked" },
  details_erased: { word: "Details erased", tone: "neutral", icon: "blocked" },
  blocked_withdrawn: { word: "Blocked · withdrawn", tone: "bad", icon: "blocked" },
  minor_guardian: { word: "Minor · guardian request", tone: "warn", icon: "alert" },

  stalled: { word: "Stalled", tone: "warn", icon: "waiting" },

  key_active: { word: "Active", tone: "good", icon: "ok" },
  key_revoked: { word: "Revoked", tone: "bad", icon: "blocked" },
  signature_valid: { word: "Signature valid", tone: "good", icon: "ok" },
  signature_invalid: { word: "Signature not valid", tone: "bad", icon: "alert" },
};

export const BADGE_KINDS = Object.keys(BADGES) as BadgeKind[];

export function isBadgeKind(v: unknown): v is BadgeKind {
  return typeof v === "string" && Object.hasOwn(BADGES, v);
}

export function statusBadge(kind: BadgeKind): BadgeView {
  const b = BADGES[kind];
  const tint = TONE_TINTS[b.tone];
  return { kind, ...b, tint, className: `pill ${tint} status-badge` };
}

/**
 * The text a badge shows with an optional detail after its word: "Sent · reminder in 3 days", "Won · ₹1,45,000". The word stays
 * the plain phrase of the map; a blank detail shows the word alone.
 */
export function statusBadgeText(kind: BadgeKind, detail?: string | null): string {
  const d = (detail ?? "").replace(/\s+/g, " ").trim();
  return d === "" ? BADGES[kind].word : `${BADGES[kind].word} · ${d}`;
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
  /** The *Simulated* tag of Addendum 15.3 (styles/components.css). */
  className: "sim-tag";
  icon: IconName;
}
export function simulatedLabel(): SimulatedView {
  return { label: SIMULATED_LABEL, description: "This is sample content, not real data.", className: "sim-tag", icon: "simulated" };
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

// "Not legal advice" is in the legal strip at the foot of every page (components/shell/chrome-model.ts, CR1-R22.1), which
// replaced the per-page legal banner.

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
