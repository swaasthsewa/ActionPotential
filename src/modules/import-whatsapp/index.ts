// WhatsApp_Parser (AC-R5.1, AC-R5.2, AC-R5.3a, AC-R5.6, AC-R5.14).
// Pure: no network, no clock, no environment. Never throws; returns messages, unparsed lines and the date order.
import { inflateRawSync } from "node:zlib";

export type DateOrder = "dayFirst" | "monthFirst";
export type MessageKind = "text" | "system" | "media" | "deleted";

export interface ParsedMessage {
  /** null for system lines. */
  sender: string | null;
  /** Full text, continuation lines joined with "\n". Placeholders keep their original wording. */
  text: string;
  kind: MessageKind;
  /** The two leading date numbers and the four-digit year, as written. */
  dateParts: { first: number; second: number; year: number };
  time: { hour: number; minute: number; second: number };
  /** Local date-time "YYYY-MM-DDTHH:MM:SS" (no zone: exports carry none), or null while the date order is ambiguous. */
  at: string | null;
  /** 1-based line number of the message's first line in the decoded text (kept as source_items.raw_ref, CR1-R33.2). */
  line: number;
}

export interface UnparsedLine {
  /** 1-based line number in the decoded text. */
  line: number;
  text: string;
}

export interface DateOrderResult {
  /** resolved: one order fits. ambiguous: both remain possible (AC-R5.3b). none: no dated line. */
  status: "resolved" | "ambiguous" | "none";
  order: DateOrder | null;
  possible: DateOrder[];
  /** Why no order was chosen: "no_order_fits" when dated lines exist but neither order fits all of them. */
  reason: "no_order_fits" | null;
}

export interface ParseResult {
  messages: ParsedMessage[];
  unparsed: UnparsedLine[];
  dateOrder: DateOrderResult;
  /**
   * zip_unreadable / zip_no_txt: the .zip could not be read or holds no .txt entry.
   * too_large: the text is over the size cap (see refusal).
   * invalid_date_order: the caller's dateOrder was not "dayFirst" or "monthFirst" and was ignored.
   * internal_error: the parser failed unexpectedly; the empty result does not mean an empty file.
   */
  issue: "zip_unreadable" | "zip_no_txt" | "too_large" | "invalid_date_order" | "internal_error" | null;
  /** User-facing refusal text when the file was not parsed (too_large). */
  refusal: string | null;
}

export interface ParseOptions {
  /** The user's answer when both orders remain possible. */
  dateOrder?: DateOrder;
}

export const MAX_TXT_BYTES = 50 * 1024 * 1024;
const TOO_LARGE = "This chat file is larger than 50 MB. Export the chat again without media or for a shorter period.";
const NO_DATES = (): DateOrderResult => ({ status: "none", order: null, possible: [], reason: null });

// ---------- input ----------

export function parse(input: string | Uint8Array | ArrayBuffer, options: ParseOptions = {}): ParseResult {
  try {
    let text: string;
    let issue: ParseResult["issue"] = null;
    if (options.dateOrder !== undefined && options.dateOrder !== "dayFirst" && options.dateOrder !== "monthFirst") {
      issue = "invalid_date_order";
      options = { ...options, dateOrder: undefined };
    }
    const tooLarge = (): ParseResult => ({ messages: [], unparsed: [], dateOrder: NO_DATES(), issue: "too_large", refusal: TOO_LARGE });
    if (typeof input === "string") {
      if (Buffer.byteLength(input, "utf8") > MAX_TXT_BYTES) return tooLarge();
      text = input;
    } else {
      const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
      if (isZip(bytes)) {
        const entry = readZipText(bytes);
        if (entry === "too_large") return tooLarge();
        if (entry === "unreadable" || entry === "no_txt") {
          issue = entry === "unreadable" ? "zip_unreadable" : "zip_no_txt";
          text = "";
        } else {
          text = decode(entry);
        }
      } else {
        if (bytes.length > MAX_TXT_BYTES) return tooLarge();
        text = decode(bytes);
      }
    }
    return { ...parseText(text, options), issue, refusal: null };
  } catch {
    return { messages: [], unparsed: [], dateOrder: NO_DATES(), issue: "internal_error", refusal: null };
  }
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: false }).decode(bytes).replace(/^\uFEFF/, "");
}

/**
 * The chat text of a .txt or .zip export, read exactly as parse() reads it (media entries are never inflated). The import flow
 * keeps this text while it asks "Which of these is you?", so the raw file can be dropped at once (task 19.3). Never throws.
 */
export function chatText(input: Uint8Array): { ok: true; text: string } | { ok: false; issue: "zip_unreadable" | "zip_no_txt" | "too_large" | "internal_error" } {
  try {
    if (isZip(input)) {
      const entry = readZipText(input);
      if (entry === "too_large") return { ok: false, issue: "too_large" };
      if (entry === "unreadable") return { ok: false, issue: "zip_unreadable" };
      if (entry === "no_txt") return { ok: false, issue: "zip_no_txt" };
      return { ok: true, text: decode(entry) };
    }
    if (input.length > MAX_TXT_BYTES) return { ok: false, issue: "too_large" };
    return { ok: true, text: decode(input) };
  } catch {
    return { ok: false, issue: "internal_error" };
  }
}

// ---------- zip (stored and deflate; only the .txt entry is read, media is never inflated) ----------

function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

function readZipText(b: Uint8Array): Uint8Array | "unreadable" | "no_txt" | "too_large" {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return "unreadable";
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  let best: { name: string; flags: number; method: number; csize: number; usize: number; local: number } | null = null;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) return "unreadable";
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    if (p + 46 + nameLen > b.length) return "unreadable";
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const lower = name.toLowerCase();
    if (!lower.endsWith(".txt") || name.endsWith("/") || lower.startsWith("__macosx/")) continue;
    const cand = { name, flags, method, csize, usize, local };
    const preferred = lower === "_chat.txt" || lower.endsWith("/_chat.txt");
    if (best === null || (preferred && !(best.name.toLowerCase().endsWith("_chat.txt")))) best = cand;
  }
  if (best === null) return "no_txt";
  if ((best.flags & 1) !== 0) return "unreadable";
  if (best.usize > MAX_TXT_BYTES) return "too_large";
  const l = best.local;
  if (l + 30 > b.length || v.getUint32(l, true) !== 0x04034b50) return "unreadable";
  const start = l + 30 + v.getUint16(l + 26, true) + v.getUint16(l + 28, true);
  if (start + best.csize > b.length) return "unreadable";
  const data = b.subarray(start, start + best.csize);
  try {
    if (best.method === 0) return data;
    if (best.method === 8) return new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_TXT_BYTES }));
  } catch (e) {
    return (e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : "unreadable";
  }
  return "unreadable";
}

// ---------- text ----------

const MARKS = /^[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]+/;
const DATE = String.raw`(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})`;
const TIME = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*([aApP])\.?[mM]\.?)?`;
const ANDROID = new RegExp(String.raw`^${DATE},?\s+${TIME}\s+-\s+(.*)$`);
const IPHONE = new RegExp(String.raw`^\[${DATE},?\s+${TIME}\]\s*(.*)$`);
const SENDER = /^([^:]{1,64}):(?: (.*))?$/;
const SYSTEM_PREFIX = /^(Messages and calls are end-to-end encrypted|Your security code with )/;
const MEDIA = [
  /^<Media omitted>$/i,
  /^(image|video|audio|sticker|GIF|document|contact card) omitted$/i,
  /^<attached: .+>$/,
  /^.+ \(file attached\)$/,
];
const DELETED = /^(This message was deleted|You deleted this message)\.?$/i;

interface Entry {
  line: number;
  first: number;
  second: number;
  year: number;
  hour: number;
  minute: number;
  sec: number;
  sender: string | null;
  lines: string[];
}

function headerOf(raw: string): RegExpExecArray | null {
  const s = raw.replace(MARKS, "");
  return ANDROID.exec(s) ?? IPHONE.exec(s);
}

function daysIn(month: number, year: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function validDate(day: number, month: number, year: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysIn(month, year);
}

function dayMonth(e: { first: number; second: number }, order: DateOrder): { day: number; month: number } {
  return order === "dayFirst" ? { day: e.first, month: e.second } : { day: e.second, month: e.first };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function sortKey(e: Entry, order: DateOrder): number {
  const { day, month } = dayMonth(e, order);
  return ((((e.year * 13 + month) * 32 + day) * 24 + e.hour) * 60 + e.minute) * 60 + e.sec;
}

function parseText(text: string, options: ParseOptions): Omit<ParseResult, "issue" | "refusal"> {
  const unparsed: UnparsedLine[] = [];
  const entries: Entry[] = [];
  let cur: Entry | null = null;
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const m = headerOf(raw);
    if (m === null) {
      if (cur !== null) cur.lines.push(raw);
      else if (raw.trim() !== "") unparsed.push({ line: i + 1, text: raw });
      continue;
    }
    const [, d1, d2, yy, h, mi, s, ap, rest] = m;
    let hour = Number(h);
    const minute = Number(mi);
    const sec = s === undefined ? 0 : Number(s);
    const ok = ap === undefined ? hour <= 23 : hour >= 1 && hour <= 12;
    if (!ok || minute > 59 || sec > 59) {
      cur = null;
      unparsed.push({ line: i + 1, text: raw });
      continue;
    }
    if (ap !== undefined) hour = (hour % 12) + (ap.toLowerCase() === "p" ? 12 : 0);
    const year = yy.length === 2 ? 2000 + Number(yy) : Number(yy);
    let sender: string | null = null;
    let first = rest;
    if (!SYSTEM_PREFIX.test(rest.replace(MARKS, ""))) {
      const sm = SENDER.exec(rest);
      if (sm !== null) {
        sender = sm[1].trim();
        first = sm[2] ?? "";
      }
    }
    cur = { line: i + 1, first: Number(d1), second: Number(d2), year, hour, minute, sec, sender, lines: [first] };
    entries.push(cur);
  }

  // A header whose date fits neither order is not a message.
  const fitsEither = (e: Entry) => validDate(e.first, e.second, e.year) || validDate(e.second, e.first, e.year);
  const dated: Entry[] = [];
  const dropped = new Set<Entry>();
  for (const e of entries) {
    if (fitsEither(e)) dated.push(e);
    else dropped.add(e);
  }

  const dateOrder = chooseOrder(dated, options.dateOrder);
  const messages: ParsedMessage[] = [];
  for (const e of entries) {
    const order = dateOrder.order;
    if (dropped.has(e) || (order !== null && !fitsOrder(e, order))) {
      unparsed.push({ line: e.line, text: [...e.lines].join("\n") });
      continue;
    }
    while (e.lines.length > 1 && e.lines[e.lines.length - 1].trim() === "") e.lines.pop();
    const body = e.lines.join("\n");
    let at: string | null = null;
    if (order !== null) {
      const { day, month } = dayMonth(e, order);
      at = `${pad(e.year, 4)}-${pad(month)}-${pad(day)}T${pad(e.hour)}:${pad(e.minute)}:${pad(e.sec)}`;
    }
    messages.push({
      sender: e.sender,
      text: body,
      kind: classify(e.sender, body),
      dateParts: { first: e.first, second: e.second, year: e.year },
      time: { hour: e.hour, minute: e.minute, second: e.sec },
      at,
      line: e.line,
    });
  }
  unparsed.sort((a, b) => a.line - b.line);
  return { messages, unparsed, dateOrder };
}

function fitsOrder(e: Entry, order: DateOrder): boolean {
  const { day, month } = dayMonth(e, order);
  return validDate(day, month, e.year);
}

function classify(sender: string | null, body: string): MessageKind {
  if (sender === null) return "system";
  const t = body.replace(MARKS, "").trim();
  if (DELETED.test(t)) return "deleted";
  if (MEDIA.some((re) => re.test(t))) return "media";
  return "text";
}

function chooseOrder(dated: Entry[], forced: DateOrder | undefined): DateOrderResult {
  if (dated.length === 0) return NO_DATES();
  const orders: DateOrder[] = ["dayFirst", "monthFirst"];
  const valid = orders.filter((o) => dated.every((e) => fitsOrder(e, o)));
  // Validity decides first. Ordering only separates two orders that are both valid.
  const ordered = (o: DateOrder): boolean => {
    let prev = -Infinity;
    for (const e of dated) {
      const k = sortKey(e, o);
      if (k < prev) return false;
      prev = k;
    }
    return true;
  };
  if (forced !== undefined) {
    const sorted = valid.filter(ordered);
    return { status: "resolved", order: forced, possible: sorted.length > 0 ? sorted : valid, reason: null };
  }
  if (valid.length === 1) return { status: "resolved", order: valid[0], possible: valid, reason: null };
  if (valid.length === 2) {
    const sorted = valid.filter(ordered);
    if (sorted.length === 1) return { status: "resolved", order: sorted[0], possible: sorted, reason: null };
  }
  return { status: "ambiguous", order: null, possible: valid, reason: valid.length === 0 ? "no_order_fits" : null };
}
