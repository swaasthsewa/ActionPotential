// View-model for the Import result part of /imports/[id] (tasks 19.3, 20.2, AC-R5.10, AC-R6.4b, AC-R6.7, AC-R31.5). Pure.
// Facts are grouped by kind, each with its exact quote as Evidence. The mailbox filter report and "You owe a reply" list come from
// the import's counts, written when the user answered.
import { SKIP_REASON_TEXT } from "./import-flows.ts";
import type { SkipReason } from "../modules/import-mailbox/index.ts";

export interface ResultFact {
  kind: string;
  value: string;
  quote: string;
  confidence: string;
}

export const FACT_GROUPS: { kind: string; label: string }[] = [
  { kind: "person", label: "People" },
  { kind: "organisation", label: "Organisations" },
  { kind: "price", label: "Prices quoted" },
  { kind: "promise", label: "Promises" },
  { kind: "need", label: "Needs" },
  { kind: "objection", label: "Objections" },
  { kind: "stage_hint", label: "Where the deal stands" },
];

export interface ImportResultView {
  sentence: string | null;
  /** One row per distinct value; a value found in several windows or threads keeps every quote (up to 5) as its Evidence. */
  groups: { label: string; facts: { value: string; quotes: string[]; confidence: string; low: boolean }[] }[];
  mailbox: { kept: number; threads: number; skipped: { label: string; count: number }[]; oweReply: { subject: string; from: string; lastAt: string | null }[] } | null;
  chat: { messages: number; counterpart: string | null; from: string | null; to: string | null } | null;
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const s = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v.slice(0, 300) : null);

export function importResultView(source: string, status: string, counts: Record<string, unknown>, facts: ResultFact[]): ImportResultView {
  const RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const merged = (kind: string) => {
    const byValue = new Map<string, { value: string; quotes: string[]; confidence: string; low: boolean }>();
    for (const f of facts.filter((x) => x.kind === kind)) {
      const key = f.value.trim().toLowerCase();
      const row = byValue.get(key) ?? { value: f.value, quotes: [], confidence: f.confidence, low: true };
      if (!row.quotes.includes(f.quote) && row.quotes.length < 5) row.quotes.push(f.quote);
      if ((RANK[f.confidence] ?? 0) > (RANK[row.confidence] ?? 0)) row.confidence = f.confidence;
      row.low = row.confidence === "low";
      byValue.set(key, row);
    }
    return [...byValue.values()];
  };
  const groups = FACT_GROUPS.map((g) => ({ label: g.label, facts: merged(g.kind) })).filter((g) => g.facts.length > 0);
  const total = groups.reduce((n, g) => n + g.facts.length, 0);
  const people = groups.find((g) => g.label === "People")?.facts.length ?? 0;
  const sentence =
    status === "done"
      ? total === 0
        ? "The file was read, and nothing could be taken from it."
        : `${total} ${total === 1 ? "fact" : "facts"} found, about ${people} ${people === 1 ? "person" : "people"}. Each one shows the words it came from.`
      : status === "processing"
        ? "The file is being read. Check again in a moment."
        : null;
  let mailbox: ImportResultView["mailbox"] = null;
  if (source === "mbox" && (status === "processing" || status === "done")) {
    const skipped = counts.skipped && typeof counts.skipped === "object" ? (counts.skipped as Record<string, unknown>) : {};
    const owe = Array.isArray(counts.oweReply) ? counts.oweReply : [];
    mailbox = {
      kept: n(counts.kept),
      threads: n(counts.threads),
      skipped: Object.entries(skipped)
        .filter(([k]) => Object.hasOwn(SKIP_REASON_TEXT, k))
        .map(([k, v]) => ({ label: SKIP_REASON_TEXT[k as SkipReason], count: n(v) })),
      oweReply: owe
        .map((o) => (o && typeof o === "object" ? (o as Record<string, unknown>) : {}))
        .map((o) => ({ subject: s(o.subject) ?? "(no subject)", from: s(o.from) ?? "unknown", lastAt: s(o.lastAt) }))
        .slice(0, 50),
    };
  }
  const chat = source === "whatsapp" && (status === "processing" || status === "done") ? { messages: n(counts.messages), counterpart: s(counts.counterpart), from: s(counts.from), to: s(counts.to) } : null;
  return { sentence, groups, mailbox, chat };
}
