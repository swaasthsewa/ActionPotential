// Import start and answer flow (tasks 18.3, 19.3, 20.2; docs/decisions.md 2026-12-01 "Browser upload path for imports").
// The Web process checks and parses the uploaded file, keeps only its decoded text while a question is open, and on the answer
// writes Source_Items and starts the shared pipeline. The raw file is never stored.
//
// WhatsApp: "Which of these is you?" (and the date order when both remain possible), then windows of about 150 messages with
// 20 overlap (AC-R5.5), each one Source_Item, the user's lines written as "You" (a contact named "You" or "me" as "<name>
// (contact)", look-alike speaker lines escaped, CR2-R14.4), times read in the Workspace's zone (CR2-R14.1). More than one other sender: refused as a group
// chat, nothing stored (AC-R5.4). Mailbox: "Which of these addresses are yours?", then one Source_Item per kept thread, with the
// filter report and the "You owe a reply" list kept in the import's counts (AC-R6.4b, AC-R6.7).
import { chatText, parse, type DateOrder, type ParseResult } from "../import-whatsapp/index.ts";
import { decodeMailboxInput, parseMailbox, type MailboxResult } from "../import-mailbox/index.ts";
import { dateRange, mailboxFlowView, whatsappFlowView, type WhatsappFlowView } from "../../views/import-flows.ts";
import { inspect, sha256Hex, SIZE_LIMITS, type Refusal, type Sniffed, type UploadKind } from "../upload/index.ts";
import { encodeLineRef } from "./line-ref.ts";
import { contactLabel, escapeContinuation, escapeMailBody, mailFromLabel, USER_LABEL } from "./speaker.ts";
import { knownTimeZone, zonedToUtc } from "./time-zone.ts";

import { IMPORT_KINDS, isChatSource, PASTE_SOURCE, type FileImportKind, type ImportSourceKind } from "./sources.ts";
import type { DirectUploads, UploadRule } from "../../platform/storage/direct-upload.ts";
import { parseRawKey } from "../../platform/storage/raw-keys.ts";

// A pasted chat is source "paste" (importSnippet, CR2-R26.1, src/modules/imports/snippet.ts); sources.ts holds the list.
export { CHAT_SOURCES, IMPORT_KINDS, isChatSource, PASTE_SOURCE, type FileImportKind, type ImportSourceKind } from "./sources.ts";

/**
 * Parses a chat's text. A pasted chat whose dates fit both orders is read day first (the order Indian phones use), so a short
 * paste asks nothing about dates (W2-G5); an export asks (AC-R5.3b). An answer given by the user always wins.
 */
export function parseChat(source: string, text: string, dateOrder?: DateOrder): ParseResult {
  if (dateOrder) return parse(text, { dateOrder });
  const r = parse(text);
  return source === PASTE_SOURCE && r.dateOrder.status === "ambiguous" && r.dateOrder.possible.includes("dayFirst") ? parse(text, { dateOrder: "dayFirst" }) : r;
}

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
  /** The Workspace's time zone (workspaces.timezone), to read a chat's local times (CR2-R14.1). Absent: Asia/Kolkata. */
  timeZone?: string;
}

export interface ImportWriteStore {
  /**
   * Inserts the import with its pending text. Returns the existing id instead when the same file was imported before (AC-R29.7).
   * `sizeBytes` is the uploaded file's size, for the plan's import_max_mb; the Postgres store throws LimitRefused at a hard
   * plan limit (CR1-R56.5), and nothing is stored.
   * `items` (a paste that needs no question, W2-G5): the Source_Items are written and pipeline_extract is enqueued in the same
   * transaction, so the import is either not there or on its way. `startedBy` is null when no member is named (a contract call
   * without an actor); the audit row then names "system".
   */
  create(
    ws: string,
    i: {
      source: ImportSourceKind;
      fileHash: string;
      startedBy: string | null;
      pendingText: string | null;
      status: string;
      counts: Record<string, unknown>;
      errors: string[];
      sizeBytes?: number;
      items?: NewSourceItem[];
      /**
       * A file the browser put in S3 (CR2-R37.1): the import is made with status "pending" and a placeholder hash, and an
       * import_receive job for this key is enqueued in the same transaction; the Worker reads the file (receiveImport).
       */
      receiveKey?: string;
    },
  ): Promise<{ id: string; created: boolean }>;
  /**
   * The Worker's answer for an import made from an S3 upload: the file's hash and decoded text (the question then opens, as for
   * a file posted to the Web process), or a refusal with its plain words. Applies only while the import is still "pending", so
   * a retried job writes once. The same file imported before refuses this one and names the earlier import (AC-R29.7).
   */
  received?(ws: string, id: string, r: { ok: true; fileHash: string; pendingText: string; sizeBytes: number } | { ok: false; message: string }): Promise<"done" | "duplicate" | "gone">;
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

const UPLOAD_KIND: Record<FileImportKind, UploadKind> = { whatsapp: "whatsapp", mbox: "mbox" };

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
  if (!IMPORT_KINDS.includes(kind as FileImportKind)) return { ok: false, code: "kind", message: "Choose a WhatsApp chat or a mailbox file." };
  const source = kind as FileImportKind;
  const read = readImportFile(source, bytes);
  if (!read.ok) return read;
  const r = await store.create(ws, { source, fileHash: read.fileHash, startedBy: memberId, pendingText: read.text, status: "needs_answer", counts: {}, errors: [], sizeBytes: bytes.length });
  return { ok: true, id: r.id, duplicate: !r.created };
}

const TOO_LARGE_WORDS = (source: FileImportKind): string =>
  source === "whatsapp" ? CHAT_ISSUES.too_large : "This mailbox file is larger than 200 MB. Export a shorter period or fewer folders and try again.";

/**
 * The checks of the Upload_Service on a whole file (size per kind, content sniffing that ignores the declared type, zip
 * traversal and expansion bomb), then its content hash and decoded text. Shared by the Web path (startImport) and the Worker
 * path for S3 uploads (receiveImport).
 */
export function readImportFile(source: FileImportKind, bytes: Uint8Array): { ok: true; fileHash: string; text: string } | Extract<StartResult, { ok: false }> {
  if (bytes.length > SIZE_LIMITS[UPLOAD_KIND[source]]) return { ok: false, code: "too_large", message: TOO_LARGE_WORDS(source) };
  const checked = inspect(UPLOAD_KIND[source], bytes);
  if (!checked.ok) return { ok: false, code: checked.code, message: checked.reason };
  const text = decodeFor(source, bytes, checked.sniffed);
  if (!text.ok) return { ok: false, code: "unreadable", message: text.message };
  return { ok: true, fileHash: sha256Hex(bytes), text: text.text };
}

// ---------- files the browser put in S3 (CR-02 W3-L3, CR2-R37.1) ----------

/** The Worker queue that reads an import's file from S3 (receiveImport). */
export const IMPORT_RECEIVE_QUEUE = "import_receive";

/** The direct upload rule of each file kind: its size limit and the types a browser gives such a file. */
export const IMPORT_UPLOAD_RULES: Record<FileImportKind, UploadRule> = {
  whatsapp: { purpose: "import_whatsapp", maxBytes: SIZE_LIMITS.whatsapp, contentTypes: ["text/plain", "application/zip", "application/x-zip-compressed", "application/octet-stream"] },
  mbox: { purpose: "import_mbox", maxBytes: SIZE_LIMITS.mbox, contentTypes: ["application/mbox", "message/rfc822", "text/plain", "application/octet-stream"] },
};

/**
 * Starts an import from a file the browser PUT to S3 and the route checked (DirectUploads.received). The import waits as
 * "pending" with a placeholder hash, and the Worker reads, checks and decodes the file (receiveImport), so the Web process never
 * holds it. Plan limits (import_max_mb, imports_month) apply here as for a posted file.
 */
export async function startUploadedImport(store: ImportWriteStore, ws: string, memberId: string, kind: string, file: { key: string; sizeBytes: number }): Promise<StartResult> {
  if (!IMPORT_KINDS.includes(kind as FileImportKind)) return { ok: false, code: "kind", message: "Choose a WhatsApp chat or a mailbox file." };
  const source = kind as FileImportKind;
  if (file.sizeBytes > IMPORT_UPLOAD_RULES[source].maxBytes) return { ok: false, code: "too_large", message: TOO_LARGE_WORDS(source) };
  const upload = parseRawKey(file.key);
  if (!upload || upload.purpose !== IMPORT_UPLOAD_RULES[source].purpose) return { ok: false, code: "unknown_file", message: "The file was not found. Send it again." };
  const r = await store.create(ws, { source, fileHash: `upload:${upload.uploadId}`, startedBy: memberId, pendingText: null, status: "pending", counts: {}, errors: [], sizeBytes: file.sizeBytes, receiveKey: file.key });
  return { ok: true, id: r.id, duplicate: !r.created };
}

/**
 * The Worker side of an S3 upload: reads the file within its kind's limit, runs readImportFile, records the answer, then
 * deletes the object. A failure before the answer is recorded throws and keeps the object, so the job's retry can read it again;
 * the bucket's raw/ rule deletes anything a last failed attempt leaves.
 */
export async function receiveImport(deps: { store: ImportWriteStore; uploads: DirectUploads | null }, ws: string, importId: string, kind: string, key: string): Promise<void> {
  const received = deps.store.received;
  if (!received) throw new Error("this import store cannot receive uploads");
  if (!IMPORT_KINDS.includes(kind as FileImportKind)) throw new Error("import_receive needs a file kind");
  const source = kind as FileImportKind;
  if (!deps.uploads) throw new Error("this import's file is in S3, but the Worker has no S3 storage");
  const got = await deps.uploads.read(ws, IMPORT_UPLOAD_RULES[source], key);
  if (!got.ok) {
    await received.call(deps.store, ws, importId, { ok: false, message: got.code === "too_large" ? TOO_LARGE_WORDS(source) : "The file was not found. Send it again." });
  } else {
    const read = readImportFile(source, got.bytes);
    await received.call(deps.store, ws, importId, read.ok ? { ok: true, fileHash: read.fileHash, pendingText: read.text, sizeBytes: got.bytes.length } : { ok: false, message: read.message });
  }
  await deps.uploads.discard(key);
}

function decodeFor(source: FileImportKind, bytes: Uint8Array, _sniffed: Sniffed): { ok: true; text: string } | { ok: false; message: string } {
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

/** A pasted chat asks the same questions as a WhatsApp export (`source` "whatsapp"), so the page shows one form. */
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
  if (isChatSource(row.source)) return { source: "whatsapp", flow: whatsappFlowView(parseChat(row.source, row.pendingText, isOrder(dateOrder) ? dateOrder : undefined)) };
  const r = parseMailbox(row.pendingText);
  return { source: "mbox", sentence: "Which of these addresses are yours?", kept: r.kept.length, skipped: r.skipped.length, addresses: mailParticipants(r) };
}

// ---------- the answer step ----------

/** The time as written in the export, at the start of each message line; the window text keeps the chat's own local times. */
const stamp = (at: string | null): string => (at ? `[${at.slice(0, 16).replace("T", " ")}] ` : "");

export interface ChatWindowOptions {
  size?: number;
  overlap?: number;
  /**
   * The Workspace's time zone (workspaces.timezone). Exports carry the phone's local time and no zone, so each time is read
   * in this zone and stored as its UTC instant (CR2-R14.1). Defaults to Asia/Kolkata, the column's default.
   */
  timeZone?: string;
}

/** A message's text with its continuation lines escaped, so none of them reads as a new speaker line (speaker.ts). */
const messageText = (text: string): string =>
  text
    .split("\n")
    .map((line, k) => (k === 0 ? line : escapeContinuation(line)))
    .join("\n");

/**
 * Windows of about 150 messages with 20 overlap. The user's lines are "You"; a contact whose name reads as "You" or "me" is
 * written "<name> (contact)", and continuation lines that look like a speaker line are escaped (CR2-R14.4). System, media
 * and deleted lines are left out. `occurredAt` is the UTC instant of the window's first message in the Workspace's zone.
 */
export function chatWindows(r: ParseResult, me: string, opts: ChatWindowOptions | number = {}, legacyOverlap?: number): NewSourceItem[] {
  const o: ChatWindowOptions = typeof opts === "number" ? { size: opts, overlap: legacyOverlap } : opts;
  const size = o.size ?? WINDOW_SIZE;
  const overlap = o.overlap ?? WINDOW_OVERLAP;
  const timeZone = knownTimeZone(o.timeZone);
  const msgs = r.messages.filter((m) => m.kind === "text" && m.sender !== null);
  const out: NewSourceItem[] = [];
  const step = Math.max(1, size - overlap);
  for (let start = 0; start < msgs.length; start += step) {
    const slice = msgs.slice(start, start + size);
    const other = slice.find((m) => m.sender !== me)?.sender ?? null;
    const counterpart = other === null ? null : contactLabel(other);
    const rendered = slice.map((m) => `${stamp(m.at)}${m.sender === me ? USER_LABEL : contactLabel(m.sender as string)}: ${messageText(m.text)}`);
    // A message's continuation lines follow its first line in the export, so text line k of a message is export line m.line + k.
    const lines = slice.flatMap((m, i) => rendered[i]!.split("\n").map((_, k) => m.line + k));
    out.push({
      kind: "chat_window",
      occurredAt: zonedToUtc(slice[0].at, timeZone),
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
  // A pasted chat with two senders asks "Which of these is you?" here too (W2-G5, src/modules/imports/snippet.ts).
  if (!row || !isChatSource(row.source)) return { ok: false, code: "not_found", message: "That import was not found." };
  if (row.pendingText === null) return { ok: false, code: "answered", message: "This import was already answered." };
  const order = isOrder(a.dateOrder) ? a.dateOrder : undefined;
  const parsed = parseChat(row.source, row.pendingText, order);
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
      const items = chatWindows(parsed, a.me as string, { timeZone: row.timeZone });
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
        // A sender named "You" and a fake header in a body cannot pose as the user's own mail (CR2-R14.4, speaker.ts).
        return `From: ${mailFromLabel(m.from, a !== null && own.has(a))}\nDate: ${m.at ?? "unknown"}\nSubject: ${m.subject}\n\n${escapeMailBody(m.body)}`;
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
