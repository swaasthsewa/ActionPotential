// View-model for the Import result part of /imports/[id] (tasks 19.3, 20.2, AC-R5.10, AC-R6.4b, AC-R6.7, AC-R31.5). Pure.
// Facts are grouped by kind, each with its exact quote as Evidence. The mailbox filter report and "You owe a reply" list come from
// the import's counts, written when the user answered.
// CR-02 W3-G7: a group chat import says how many buyers were chosen; a mailbox says how many threads were split by sender.
import { contactAskView, SKIP_REASON_TEXT, type ContactAskView } from "./import-flows.ts";
import type { SkipReason } from "../modules/import-mailbox/index.ts";
import { SKIP_REASONS, type PromiseLine } from "../modules/imports/conversation.ts";
import { isOverdue } from "../modules/imports/promises.ts";
import { isChatSource, PASTE_SOURCE } from "../modules/imports/sources.ts";

export interface ResultFact {
  kind: string;
  value: string;
  quote: string;
  confidence: string;
  /** A Simulator port wrote the fact (facts.simulated, CR1-R14.1). */
  simulated?: boolean;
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
  groups: { label: string; facts: ResultFactRow[] }[];
  mailbox: { kept: number; threads: number; skipped: { label: string; count: number }[]; oweReply: { subject: string; from: string; lastAt: string | null }[] } | null;
  chat: { messages: number; counterpart: string | null; from: string | null; to: string | null; group: GroupLine | null } | null;
  /** A mailbox's threads where several outside addresses wrote, each sender read as their own person (W3-G7). */
  multiParty: string | null;
  /** AC-R5.8: who promised what and by when; overdue when the date is before today's date from the Clock. */
  promises: { what: string; who: string; due: string; overdue: boolean; quote: string; simulated: boolean }[];
  /** AC-R36.7: the import_existing_conversation Basis recorded from this import, with the reasons for anyone left out. */
  basis: { sentence: string; skipped: string[] } | null;
  /** CR2-R14.2: the inline question for the other person's WhatsApp number when the chat has none, or the wait after it. */
  contact: ContactAskView | null;
}

/**
 * One distinct value. `simulated`: at least one of the facts merged into it was written by a Simulator, so it shows the
 * *Simulated* tag (CR1-R14.2, AC-R34.15).
 */
export interface ResultFactRow {
  value: string;
  quotes: string[];
  confidence: string;
  low: boolean;
  simulated: boolean;
}

/** A WhatsApp group chat import (W3-G7, CR2-R44.1): how many buyers were chosen, in plain words. */
export interface GroupLine {
  buyers: number;
  participants: number;
  sentence: string;
}

function groupLine(counts: Record<string, unknown>): GroupLine | null {
  const g = counts.group && typeof counts.group === "object" ? (counts.group as Record<string, unknown>) : null;
  if (!g) return null;
  const buyers = n(g.buyers);
  const participants = n(g.participants);
  const own = n(g.ownLeftOut);
  const people = (k: number) => `${k} ${k === 1 ? "person" : "people"}`;
  const sentence =
    `Group chat: ${buyers} ${buyers === 1 ? "buyer" : "buyers"} chosen out of ${people(participants)} who wrote. Only the buyers were imported, one person each.` +
    (own > 0 ? ` ${people(own)} ${own === 1 ? "is" : "are"} your business's own and ${own === 1 ? "was" : "were"} not offered.` : "");
  return { buyers, participants, sentence };
}

export interface PromiseInput {
  lines: PromiseLine[];
  /** Today's local date (YYYY-MM-DD) from the Clock. */
  today: string;
}

const KNOWN_SKIPS = new Set<string>(Object.values(SKIP_REASONS));

function promiseRows(p: PromiseInput | undefined): ImportResultView["promises"] {
  if (!p) return [];
  return p.lines.slice(0, 100).map((l) => ({
    what: l.what.slice(0, 300),
    who: l.who === null ? "Not clear who" : l.who.slice(0, 80),
    due: l.due ?? "No date given",
    overdue: isOverdue(l.due, p.today),
    quote: l.quote,
    simulated: l.simulated === true,
  }));
}

function basisView(counts: Record<string, unknown>): ImportResultView["basis"] {
  const b = counts.basis && typeof counts.basis === "object" ? (counts.basis as Record<string, unknown>) : null;
  if (!b) return null;
  const recorded = n(b.recorded);
  const skippedRaw = b.skipped && typeof b.skipped === "object" ? (b.skipped as Record<string, unknown>) : {};
  const skipped = Object.entries(skippedRaw)
    .filter(([reason]) => KNOWN_SKIPS.has(reason))
    .map(([reason, c]) => `${n(c)} ${n(c) === 1 ? "person" : "people"}: ${reason}`);
  const sentence =
    recorded === 0
      ? "No basis to follow up was recorded from this conversation."
      : `A basis to follow up was recorded for ${recorded} ${recorded === 1 ? "person" : "people"}, limited to this conversation's channel and subject.`;
  return { sentence, skipped };
}

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const s = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v.slice(0, 300) : null);

export function importResultView(source: string, status: string, counts: Record<string, unknown>, facts: ResultFact[], promises?: PromiseInput): ImportResultView {
  const RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const merged = (kind: string) => {
    const byValue = new Map<string, ResultFactRow>();
    for (const f of facts.filter((x) => x.kind === kind)) {
      const key = f.value.trim().toLowerCase();
      const row = byValue.get(key) ?? { value: f.value, quotes: [], confidence: f.confidence, low: true, simulated: false };
      if (f.simulated === true) row.simulated = true;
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
  // A pasted chat is "the text" (W2-G5); a file upload is "the file".
  const what = source === PASTE_SOURCE ? "text" : "file";
  const sentence =
    status === "done"
      ? total === 0
        ? `The ${what} was read, and nothing could be taken from it.`
        : `${total} ${total === 1 ? "fact" : "facts"} found, about ${people} ${people === 1 ? "person" : "people"}. Each one shows the words it came from.`
      : status === "processing"
        ? `The ${what} is being read. Check again in a moment.`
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
  const chat =
    isChatSource(source) && (status === "processing" || status === "done")
      ? { messages: n(counts.messages), counterpart: s(counts.counterpart), from: s(counts.from), to: s(counts.to), group: groupLine(counts) }
      : null;
  const contact = chat?.group ? null : contactAskView(source, status, counts, chat?.counterpart ?? null);
  const split = mailbox ? n(counts.multiParty) : 0;
  const multiParty =
    split > 0 ? `${split} ${split === 1 ? "thread had" : "threads had"} more than one sender outside your business, so each sender was read as their own person.` : null;
  return { sentence, groups, mailbox, chat, multiParty, promises: promiseRows(promises), basis: status === "done" ? basisView(counts) : null, contact };
}
