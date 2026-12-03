// Import start and answer flow (tasks 18.3, 19.3, 20.2; docs/decisions.md 2026-12-01 "Browser upload path for imports").
// The Web process checks and parses the uploaded file, keeps only its decoded text while a question is open, and on the answer
// writes Source_Items and starts the shared pipeline. The raw file is never stored.
//
// WhatsApp: "Which of these is you?" (and the date order when both remain possible), then windows of about 150 messages with
// 20 overlap (AC-R5.5), each one Source_Item, the user's lines written as "You". More than one other sender: refused as a group
// chat, nothing stored (AC-R5.4). Mailbox: "Which of these addresses are yours?", then one Source_Item per kept thread, with the
// filter report and the "You owe a reply" list kept in the import's counts (AC-R6.4b, AC-R6.7).
import { chatText, parse, type DateOrder, type ParseResult } from "../import-whatsapp/index.ts";
import { decodeMailboxInput, parseMailbox, type MailboxResult } from "../import-mailbox/index.ts";
import { dateRange, mailboxFlowView, whatsappFlowView, type WhatsappFlowView } from "../../views/import-flows.ts";
import { inspect, sha256Hex, SIZE_LIMITS, type Refusal, type Sniffed, type UploadKind } from "../upload/index.ts";
import { encodeLineRef } from "./line-ref.ts";

export type ImportSourceKind = "whatsapp" | "mbox";
export const IMPORT_KINDS: readonly ImportSourceKind[] = ["whatsapp", "mbox"];

export const WINDOW_SIZE = 150;
export const WINDOW_OVERLAP = 20;

export interface NewSourceItem {
  kind: "chat_window" | "mail_thread";
  occurredAt: string | null;
  authorLabel: string | null;
  text: string;
  /** source_items.raw_ref: for a chat window, the export line of each text line (src/modules/imports/line-ref.ts). */
  rawRef?: string | null;
}

export interface ImportRow {
  id: string;
  source: ImportSourceKind;
  status: string;
  counts: Record<string, unknown>;
  /** The decoded file text while a question is open; null once answered or refused. */
  pendingText: string | null;
}

export interface ImportWriteStore {
  /**
   * Inserts the import with its pending text. Returns the existing id instead when the same file was imported before (AC-R29.7).
   * `sizeBytes` is the uploaded file's size, for the plan's import_max_mb; the Postgres store throws LimitRefused at a hard
   * plan limit (CR1-R56.5), and nothing is stored.
   */
  create(
    ws: string,
    i: { source: ImportSourceKind; fileHash: string; startedBy: string; pendingText: string | null; status: string; counts: Record<string, unknown>; errors: string[]; sizeBytes?: number },
  ): Promise<{ id: string; created: boolean }>;
  get(ws: string, id: string): Promise<ImportRow | null>;
  /**
   * One transaction: drop the pending text, write the items, set status, counts and errors, and enqueue pipeline_extract when there
   * are items. Applies only while the import still needs an answer, so a double submit writes once; returns false otherwise.
   */
  finish(ws: string, id: string, r: { actor: string; status: string; counts: Record<string, unknown>; errors: string[]; items: NewSourceItem[] }): Promise<boolean>;
}

export type StartResult =
  | { ok: true; id: string; duplicate: boolean }
  | { ok: false; code: Refusal["code"] | "kind" | "unreadable"; message: string };

const UPLOAD_KIND: Record<ImportSourceKind, UploadKind> = { whatsapp: "whatsapp", mbox: "mbox" };

const CHAT_ISSUES: Record<string, string> = {
  zip_unreadable: "The .zip file could not be read. Export the chat again and try once more.",
  zip_no_txt: "The .zip file has no chat text in it. Export the chat again.",
  too_large: "This chat file is larger than 50 MB. Export the chat again without media or for a shorter period.",
  internal_error: "The chat file could not be read. Nothing was imported.",
};

/**
 * Checks and starts an import from uploaded bytes. Runs the same checks as the Upload_Service (size per kind, content sniffing
 * that ignores the declared type, zip traversal and expansion bomb), then dedupes on the content hash through the imports table.
 */
export async function startImport(store: ImportWriteStore, ws: string, memberId: string, kind: string, bytes: Uint8Array): Promise<StartResult> {
  if (!IMPORT_KINDS.includes(kind as ImportSourceKind)) return { ok: false, code: "kind", message: "Choose a WhatsApp chat or a mailbox file." };
  const source = kind as ImportSourceKind;
  if (bytes.length > SIZE_LIMITS[UPLOAD_KIND[source]]) {
    return { ok: false, code: "too_large", message: source === "whatsapp" ? CHAT_ISSUES.too_large : "This mailbox file is larger than 200 MB. Export a shorter period or fewer folders and try again." };
  }
  const checked = inspect(UPLOAD_KIND[source], bytes);
  if (!checked.ok) return { ok: false, code: checked.code, message: checked.reason };
  const fileHash = sha256Hex(bytes);
  const text = decodeFor(source, bytes, checked.sniffed);
  if (!text.ok) return { ok: false, code: "unreadable", message: text.message };
  const r = await store.create(ws, { source, fileHash, startedBy: memberId, pendingText: text.text, status: "needs_answer", counts: {}, errors: [], sizeBytes: bytes.length });
  return { ok: true, id: r.id, duplicate: !r.created };
}

function decodeFor(source: ImportSourceKind, bytes: Uint8Array, _sniffed: Sniffed): { ok: true; text: string } | { ok: false; message: string } {
  if (source === "whatsapp") {
    const t = chatText(bytes);
    return t.ok ? t : { ok: false, message: CHAT_ISSUES[t.issue] };
  }
  // The raw bytes go to the Mailbox_Importer's own decoder, so a windows-1252 mail keeps its accents instead of becoming
  // replacement characters (CR1-R6.2). The question and answer steps parse this text as parseMailbox would parse the bytes.
  return { ok: true, text: decodeMailboxInput(bytes) };
}

// ---------- the question step ----------

export interface MailParticipant {
  address: string;
  mailCount: number;
}

export type QuestionView =
  | { source: "whatsapp"; flow: WhatsappFlowView }
  | { source: "mbox"; sentence: string; kept: number; skipped: number; addresses: MailParticipant[] };

const addressOf = (from: string | null): string | null => {
  if (!from) return null;
  const m = /<([^<>\s]+)>/.exec(from) ?? /([^\s<>"',;]+@[^\s<>"',;]+)/.exec(from);
  return m ? m[1].toLowerCase() : null;
};

export function mailParticipants(r: MailboxResult): MailParticipant[] {
  const counts = new Map<string, number>();
  for (const m of r.kept) {
    const a = addressOf(m.from);
    if (a) counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  return [...counts].map(([address, mailCount]) => ({ address, mailCount })).sort((a, b) => b.mailCount - a.mailCount || a.address.localeCompare(b.address));
}

const isOrder = (v: unknown): v is DateOrder => v === "dayFirst" || v === "monthFirst";

export function questionView(row: ImportRow, dateOrder?: string): QuestionView | null {
  if (row.pendingText === null) return null;
  if (row.source === "whatsapp") return { source: "whatsapp", flow: whatsappFlowView(parse(row.pendingText, isOrder(dateOrder) ? { dateOrder } : {})) };
  const r = parseMailbox(row.pendingText);
  return { source: "mbox", sentence: "Which of these addresses are yours?", kept: r.kept.length, skipped: r.skipped.length, addresses: mailParticipants(r) };
}

// ---------- the answer step ----------

const stamp = (at: string | null): string => (at ? `[${at.slice(0, 16).replace("T", " ")}] ` : "");
/** Exports carry no time zone; the local time is stored as written (UTC label), which keeps the order and the dates. */
const instant = (at: string | null): string | null => (at ? `${at}Z` : null);

/** Windows of about 150 messages with 20 overlap; the user's lines are "You". System, media and deleted lines are left out. */
export function chatWindows(r: ParseResult, me: string, size = WINDOW_SIZE, overlap = WINDOW_OVERLAP): NewSourceItem[] {
  const msgs = r.messages.filter((m) => m.kind === "text" && m.sender !== null);
  const out: NewSourceItem[] = [];
  const step = Math.max(1, size - overlap);
  for (let start = 0; start < msgs.length; start += step) {
    const slice = msgs.slice(start, start + size);
    const counterpart = slice.find((m) => m.sender !== me)?.sender ?? null;
    const rendered = slice.map((m) => `${stamp(m.at)}${m.sender === me ? "You" : m.sender}: ${m.text}`);
    // A message's continuation lines follow its first line in the export, so text line k of a message is export line m.line + k.
    const lines = slice.flatMap((m, i) => rendered[i]!.split("\n").map((_, k) => m.line + k));
    out.push({
      kind: "chat_window",
      occurredAt: instant(slice[0].at),
      authorLabel: counterpart,
      text: rendered.join("\n"),
      rawRef: encodeLineRef(lines),
    });
    if (start + size >= msgs.length) break;
  }
  return out;
}

export type AnswerResult = { ok: true; status: string } | { ok: false; code: "not_found" | "answered" | "question"; message: string };

export interface WhatsappAnswer {
  me?: string;
  dateOrder?: string;
}

export async function answerWhatsapp(store: ImportWriteStore, ws: string, id: string, actor: string, a: WhatsappAnswer): Promise<AnswerResult> {
  const row = await store.get(ws, id);
  if (!row || row.source !== "whatsapp") return { ok: false, code: "not_found", message: "That import was not found." };
  if (row.pendingText === null) return { ok: false, code: "answered", message: "This import was already answered." };
  const order = isOrder(a.dateOrder) ? a.dateOrder : undefined;
  const parsed = parse(row.pendingText, order ? { dateOrder: order } : {});
  const flow = whatsappFlowView(parsed, typeof a.me === "string" ? a.me : null);
  const refuse = async (message: string) => {
    await store.finish(ws, id, { actor, status: "refused", counts: {}, errors: [message], items: [] });
    return { ok: true as const, status: "refused" };
  };
  switch (flow.step) {
    case "unreadable":
    case "empty":
      return refuse(flow.sentence);
    case "group_chat":
      return refuse(flow.sentence);
    case "date_order":
      return { ok: false, code: "question", message: "Choose the date order this chat uses." };
    case "who_are_you":
      return { ok: false, code: "question", message: "Choose which of these is you." };
    case "ready": {
      const items = chatWindows(parsed, a.me as string);
      const range = dateRange(parsed);
      const done = await store.finish(ws, id, {
        actor,
        status: "processing",
        counts: { total: items.length, processed: 0, failed: 0, messages: flow.messageCount, counterpart: flow.counterpart, from: range?.from ?? null, to: range?.to ?? null },
        errors: [],
        items,
      });
      return done ? { ok: true, status: "processing" } : { ok: false, code: "answered", message: "This import was already answered." };
    }
  }
}

export async function answerMailbox(store: ImportWriteStore, ws: string, id: string, actor: string, mine: string[]): Promise<AnswerResult> {
  const row = await store.get(ws, id);
  if (!row || row.source !== "mbox") return { ok: false, code: "not_found", message: "That import was not found." };
  if (row.pendingText === null) return { ok: false, code: "answered", message: "This import was already answered." };
  const r = parseMailbox(row.pendingText);
  if (r.issue === "too_large" || r.issue === "internal_error") {
    await store.finish(ws, id, { actor, status: "refused", counts: {}, errors: [r.refusal ?? "The mailbox file could not be read. Nothing was imported."], items: [] });
    return { ok: true, status: "refused" };
  }
  const own = new Set(mine.map((m) => m.trim().toLowerCase()).filter((m) => m.includes("@")));
  const view = mailboxFlowView(r, [...own]);
  const byIndex = new Map(r.kept.map((m) => [m.index, m] as const));
  const items: NewSourceItem[] = [];
  for (const t of r.threads) {
    const mails = t.mailIndexes.map((i) => byIndex.get(i)).filter((m) => m !== undefined);
    if (mails.length === 0) continue;
    const other = mails.map((m) => addressOf(m.from)).find((x) => x !== null && !own.has(x)) ?? null;
    const text = mails
      .map((m) => {
        const a = addressOf(m.from);
        return `From: ${a !== null && own.has(a) ? "You" : (m.from ?? "Unknown")}\nDate: ${m.at ?? "unknown"}\nSubject: ${m.subject}\n\n${m.body}`;
      })
      .join("\n\n");
    if (text.trim()) items.push({ kind: "mail_thread", occurredAt: mails[0].at, authorLabel: other, text });
  }
  const done = await store.finish(ws, id, {
    actor,
    status: items.length > 0 ? "processing" : "refused",
    counts: {
      total: items.length,
      processed: 0,
      failed: r.failed.length,
      kept: view.kept,
      skipped: Object.fromEntries(view.skipped.map((s) => [s.reason, s.count])),
      threads: view.threads.length,
      oweReply: view.oweReply.map((o) => ({ subject: o.subject, from: o.from, lastAt: o.lastAt })),
      myAddresses: own.size,
    },
    errors: items.length > 0 ? [] : ["No mail threads were left after newsletters and automatic mail were skipped."],
    items,
  });
  return done ? { ok: true, status: items.length > 0 ? "processing" : "refused" } : { ok: false, code: "answered", message: "This import was already answered." };
}
