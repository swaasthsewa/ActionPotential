// View-model for /imports and /imports/[id] (task 18.3, AC-R32.10, AC-R34.11, AC-R35.1). Pure: no I/O, no React.
// UNVERIFIED under Next.js. Assumptions to confirm (docs/decisions.md): imports.status holds pending, processing, done or failed;
// imports.counts holds numbers named total, processed and failed; imports.errors is a list of strings or { message } objects.

export interface ImportRecord {
  id: string;
  source: string;
  status: string;
  counts: Record<string, unknown>;
  errors: unknown[];
  /** ISO time. */
  createdAt: string;
}

import type { BadgeKind } from "../../components/shell-model.ts";

export type PageState = "empty" | "ready" | "partial" | "error";

export interface ImportRowView {
  id: string;
  href: string;
  sourceLabel: string;
  /** Plain words, never a raw code (AC-R32.10). */
  statusWord: string;
  /** The StatusBadge for the status; its word is `statusWord` (CR1-R12.1). */
  badge: BadgeKind;
  /** The reason for the status, in one sentence. */
  reason: string;
  tone: "waiting" | "working" | "good" | "warn" | "bad";
  /** Text for the live region, for example "12 of 40 items". Empty when there are no counts. */
  progressText: string;
  /** 0 to 100, or null when the total is not known. */
  percent: number | null;
  counts: { total: number | null; processed: number | null; failed: number };
  errors: string[];
  createdOn: string;
  /** CR2-R14.3: the import is waiting to start or being read, so its page checks again every REFRESH_SECONDS by itself. */
  refreshing: boolean;
}

/** How often /imports/[id] checks again while an import is in progress (CR2-R14.3). */
export const REFRESH_SECONDS = 3;
/** Statuses that are still moving without the user: the page refreshes for these and stops at any other. */
const MOVING = new Set(["pending", "processing", "running"]);

export interface ImportsPageView {
  state: PageState;
  /** The one plain sentence that opens the page (ui.md rule 7). */
  sentence: string;
  rows: ImportRowView[];
  /** What to do next, shown with the empty and error states. */
  action: { label: string; href: string } | null;
}

export const MAX_ERRORS_SHOWN = 20;
const MAX_ERROR_CHARS = 300;

const SOURCE_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp chat",
  paste: "Pasted chat",
  mbox: "Mailbox file",
  mailbox: "Mailbox file",
  email: "Email",
  image: "Photo",
  card: "Business card",
};
export const sourceLabel = (source: string): string => SOURCE_LABELS[source] ?? "Other file";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/** Error entries become short plain strings; anything that is not text or { message } is dropped. */
export function errorTexts(errors: unknown[]): string[] {
  const out: string[] = [];
  for (const e of Array.isArray(errors) ? errors : []) {
    const text = typeof e === "string" ? e : e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string" ? (e as { message: string }).message : "";
    const t = text.replace(/\s+/g, " ").trim();
    if (t) out.push(t.length > MAX_ERROR_CHARS ? `${t.slice(0, MAX_ERROR_CHARS)}...` : t);
  }
  return out;
}

export function importRowView(r: ImportRecord): ImportRowView {
  const total = num(r.counts?.total);
  const processed = num(r.counts?.processed);
  const failed = num(r.counts?.failed) ?? 0;
  const allErrors = errorTexts(r.errors);
  const errors = allErrors.slice(0, MAX_ERRORS_SHOWN);
  const problems = failed > 0 || allErrors.length > 0;
  // A pasted chat (source "paste", W2-G5) is "the text"; an upload is "the file".
  const thing = r.source === "paste" ? "text" : "file";
  let statusWord: string;
  let badge: BadgeKind;
  let reason: string;
  let tone: ImportRowView["tone"];
  switch (r.status) {
    case "needs_answer":
      statusWord = "Needs your answer";
      badge = "import_needs_answer";
      reason = `Answer the question on this page so the ${thing} can be read.`;
      tone = "waiting";
      break;
    case "refused":
      statusWord = "Not imported";
      badge = "import_not_imported";
      reason = allErrors[0] ?? `Nothing was imported from this ${thing}.`;
      tone = "bad";
      break;
    case "pending":
      statusWord = "Waiting to start";
      badge = "import_pending";
      reason = `The ${thing} is saved and waits for its turn.`;
      tone = "waiting";
      break;
    case "processing":
    case "running":
      statusWord = "In progress";
      badge = "import_in_progress";
      reason = `The ${thing} is being read. This page updates as items finish.`;
      tone = "working";
      break;
    case "done":
    case "complete":
    case "completed":
      statusWord = problems ? "Finished with problems" : "Finished";
      badge = problems ? "import_finished_problems" : "import_finished";
      reason = problems ? `Most of the ${thing} was read, but some items failed. The details are below.` : `Every item in the ${thing} was read.`;
      tone = problems ? "warn" : "good";
      break;
    case "failed":
    case "error":
      statusWord = "Stopped";
      badge = "import_stopped";
      reason = allErrors[0] ?? "It stopped before finishing.";
      tone = "bad";
      break;
    default:
      statusWord = "Status unknown";
      badge = "import_unknown";
      reason = "The import reports a status this page does not know.";
      tone = "warn";
  }
  const percent = total !== null && total > 0 && processed !== null ? Math.min(100, Math.round((processed / total) * 100)) : null;
  const progressText =
    total !== null && processed !== null ? `${processed} of ${total} items${failed > 0 ? `, ${failed} failed` : ""}` : processed !== null ? `${processed} items read` : "";
  const created = new Date(r.createdAt);
  return {
    id: r.id,
    href: `/imports/${encodeURIComponent(r.id)}`,
    sourceLabel: sourceLabel(r.source),
    statusWord,
    badge,
    reason,
    tone,
    progressText,
    percent,
    counts: { total, processed, failed },
    errors,
    createdOn: Number.isNaN(created.getTime()) ? "" : created.toISOString().slice(0, 10),
    refreshing: MOVING.has(r.status),
  };
}

export function importsSentence(rows: Pick<ImportRowView, "tone">[]): string {
  if (rows.length === 0) return "You have not imported anything yet";
  const working = rows.filter((r) => r.tone === "working" || r.tone === "waiting").length;
  const bad = rows.filter((r) => r.tone === "bad" || r.tone === "warn").length;
  const parts: string[] = [];
  if (working > 0) parts.push(`${working} ${working === 1 ? "import is" : "imports are"} still running`);
  if (bad > 0) parts.push(`${bad} ${bad === 1 ? "needs" : "need"} a look`);
  return parts.length === 0 ? `${rows.length} ${rows.length === 1 ? "import" : "imports"} finished` : parts.join("; ");
}

export type ImportsLoad = { ok: true; records: ImportRecord[] } | { ok: false };

/** The five page states of ui.md rule 8 that the server decides: empty, error, partial, ready. Loading is app/imports/(streamed)/loading.tsx. */
export function importsPageView(load: ImportsLoad): ImportsPageView {
  if (!load.ok) {
    return { state: "error", sentence: "The imports could not be loaded", rows: [], action: { label: "Try again", href: "/imports" } };
  }
  if (load.records.length === 0) {
    return { state: "empty", sentence: importsSentence([]), rows: [], action: { label: "Add your first import", href: "/imports/new" } };
  }
  const rows = load.records.map(importRowView);
  const partial = rows.some((r) => r.tone === "warn" || r.tone === "bad");
  return { state: partial ? "partial" : "ready", sentence: importsSentence(rows), rows, action: null };
}

export type ImportDetailView = { state: "error"; sentence: string; action: { label: string; href: string } } | { state: "missing" } | { state: "ready" | "partial"; sentence: string; row: ImportRowView };

export function importDetailView(load: { ok: true; record: ImportRecord | null } | { ok: false }, id: string): ImportDetailView {
  if (!load.ok) return { state: "error", sentence: "This import could not be loaded", action: { label: "Try again", href: `/imports/${encodeURIComponent(id)}` } };
  if (!load.record) return { state: "missing" };
  const row = importRowView(load.record);
  return { state: row.tone === "warn" || row.tone === "bad" ? "partial" : "ready", sentence: `${row.sourceLabel}: ${row.statusWord.toLowerCase()}`, row };
}
