// View-model for /review (task 17.4, AC-R7.1, AC-R7.4, AC-R31.2, AC-R31.6, AC-R46.4, AC-R35.1). Pure: no I/O, no React.
// UNVERIFIED under Next.js. READ ONLY for now: confirm, edit, reject and merge need write paths the Web process does not have
// (docs/decisions.md), so 17.4 stays unticked.
import { sourceLabel, type PageState } from "./imports.ts";

export type ReviewReasonCode = "low_confidence" | "flagged_source" | "extraction_refused";

export interface ReviewRecord {
  id: string;
  importId: string;
  /** imports.source of that import, or null when the import is not in this Workspace. */
  importSource: string | null;
  reason: string;
  detail: string;
  /** The Fact behind a low-confidence item. */
  fact: { kind: string; value: string; quote: string | null; confidence: string | null; status: string | null } | null;
}

export interface ReviewRowView {
  id: string;
  reasonLabel: string;
  /** Why the item is here, in plain words. */
  detail: string;
  importLabel: string;
  importHref: string | null;
  /** A Fact shows as true only once confirmed or high confidence (AC-R7.4). */
  fact: { label: string; value: string; trusted: boolean } | null;
  /** The words from the source behind the proposal (AC-R46.4). */
  evidence: string | null;
}

export interface ReviewPageView {
  state: PageState;
  sentence: string;
  rows: ReviewRowView[];
  action: { label: string; href: string } | null;
}

export const REASON_LABELS: Record<ReviewReasonCode, string> = {
  low_confidence: "Not sure about this detail",
  flagged_source: "This item was held back",
  extraction_refused: "This item could not be read",
};
export const FACT_LABELS: Record<string, string> = { name: "Name", email: "Email address", phone: "Phone number", organisation: "Organisation", title: "Job title", role: "Role" };
const MAX_TEXT = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (s: string): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}...` : t;
};

export function reviewRow(r: ReviewRecord): ReviewRowView {
  const trusted = r.fact !== null && (r.fact.status === "confirmed" || r.fact.confidence === "high");
  return {
    id: r.id,
    reasonLabel: REASON_LABELS[r.reason as ReviewReasonCode] ?? "Needs a look",
    detail: clip(r.detail),
    importLabel: r.importSource ? sourceLabel(r.importSource) : "An import",
    importHref: r.importSource && UUID.test(r.importId) ? `/imports/${encodeURIComponent(r.importId)}` : null,
    fact: r.fact ? { label: FACT_LABELS[r.fact.kind] ?? "Detail", value: clip(r.fact.value), trusted } : null,
    evidence: r.fact?.quote ? clip(r.fact.quote) : null,
  };
}

export function reviewSentence(n: number): string {
  return n === 0 ? "Nothing is waiting for your review" : `${n} ${n === 1 ? "item is" : "items are"} waiting for your review`;
}

export function reviewPageView(load: { ok: true; records: ReviewRecord[] } | { ok: false }): ReviewPageView {
  if (!load.ok) return { state: "error", sentence: "The review list could not be loaded", rows: [], action: { label: "Try again", href: "/review" } };
  const rows = load.records.map(reviewRow);
  if (rows.length === 0) return { state: "empty", sentence: reviewSentence(0), rows, action: { label: "See your imports", href: "/imports" } };
  return { state: "ready", sentence: reviewSentence(rows.length), rows, action: null };
}
