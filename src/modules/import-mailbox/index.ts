// Mailbox_Importer parsing (AC-R6.1, AC-R6.2, AC-R6.3a, AC-R6.3b, AC-R6.4a).
// Pure: no network, no clock, no AI call. Never throws; arbitrary bytes give a result (possibly empty) or issue "internal_error".

export type SkipReason = "newsletter" | "auto_reply" | "receipt" | "no_reply";

export interface Signature {
  title: string | null;
  phone: string | null;
  organisation: string | null;
  /** True when a signature block exists but the rules found fewer than two of title, phone, organisation (AC-R6.3b). */
  needsSignatureParse: boolean;
  /** The raw signature block, for the signature_parse step. Empty when the mail has none. */
  raw: string;
}

export interface ParsedMail {
  /** Position in the input, 0-based. */
  index: number;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: string | null;
  subject: string;
  /** ISO instant, or null when the Date header is missing or invalid. */
  at: string | null;
  /** Body with quoted replies and the signature removed (AC-R6.3a). */
  body: string;
  signature: Signature;
  /** True when no readable body text was found (for example an HTML-only mail that is empty after tags are removed). The mail is kept but flagged. */
  bodyEmpty: boolean;
}

export interface SkippedMail {
  index: number;
  messageId: string | null;
  from: string | null;
  subject: string;
  reason: SkipReason;
}

export interface MailThread {
  /** Mail indexes in date order (undated last, input order). */
  mailIndexes: number[];
  /** How the thread was joined: "headers" (Message-ID links) or "subject" (normalised subject and time). */
  basis: "headers" | "subject" | "single";
  subject: string;
}

export interface MailboxResult {
  kept: ParsedMail[];
  skipped: SkippedMail[];
  threads: MailThread[];
  /** Indexes of mails that could not be parsed; the other mails are still returned. */
  failed: number[];
  issue: "internal_error" | "too_large" | "threading_error" | null;
  /** Counts for the import summary. `bodyEmpty` is the number of kept mails with no readable body text, so the summary can say how many were kept without text. */
  counts: MailboxCounts;
  /** User-facing text when the input is refused (issue "too_large"). */
  refusal?: string;
}

export interface MailboxCounts {
  kept: number;
  skipped: number;
  failed: number;
  threads: number;
  bodyEmpty: number;
}

export function summarise(r: Pick<MailboxResult, "kept" | "skipped" | "failed" | "threads">): MailboxCounts {
  return { kept: r.kept.length, skipped: r.skipped.length, failed: r.failed.length, threads: r.threads.length, bodyEmpty: r.kept.filter((m) => m.bodyEmpty).length };
}

export interface MailboxOptions {
  /** "mbox" splits on "From " lines; "eml" reads one message. Default: guessed from the first line. */
  format?: "mbox" | "eml";
}

/** Subject-and-time fallback joins mails of the same normalised subject at most this far apart. */
export const SUBJECT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Input larger than this is refused (200 MB, per the spec). */
export const MAX_MAILBOX_BYTES = 200 * 1024 * 1024;
const TOO_LARGE = "This mailbox file is larger than 200 MB. Export a shorter period or fewer folders and try again.";

/**
 * The file's text as parseMailbox reads it: UTF-8 when the bytes are valid UTF-8, otherwise windows-1252. Callers that keep a
 * mailbox's text for a later parse decode the raw bytes with this, so the fallback runs before anything else decodes them.
 */
export function decodeMailboxInput(input: Uint8Array | string): string {
  if (typeof input === "string") return input;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    // Not valid UTF-8: most likely 8-bit Latin-1 bodies, read as windows-1252.
    return new TextDecoder("windows-1252").decode(input);
  }
}

// ---------- entry ----------
export function parseMailbox(input: Uint8Array | string, options: MailboxOptions = {}): MailboxResult {
  try {
    const size = typeof input === "string" ? Buffer.byteLength(input, "utf8") : input.length;
    if (size > MAX_MAILBOX_BYTES) return { kept: [], skipped: [], threads: [], failed: [], issue: "too_large", counts: summarise({ kept: [], skipped: [], threads: [], failed: [] }), refusal: TOO_LARGE };
    const text = decodeMailboxInput(input);
    const normalised = text.replace(/\r\n?/g, "\n");
    const format = options.format === "mbox" || options.format === "eml" ? options.format : /^From /.test(normalised) ? "mbox" : "eml";
    const raws = format === "mbox" ? splitMbox(normalised) : normalised.trim() === "" ? [] : [normalised];

    const kept: ParsedMail[] = [];
    const skipped: SkippedMail[] = [];
    const failed: number[] = [];
    raws.forEach((raw, index) => {
      try {
      const { headers, body } = splitMessage(raw);
      const subject = decodeWords(headers.get("subject") ?? "").trim();
      const from = headers.get("from") ? decodeWords(headers.get("from")!).trim() : null;
      const messageId = firstId(headers.get("message-id"));
      const reason = classifyHeaders(headers, from, subject);
      if (reason) {
        skipped.push({ index, messageId, from, subject, reason });
        return;
      }
      const stripped = stripQuotedAndSignature(decodeBody(headers, body));
      const parsedAt = parseMailDate(headers.get("date") ?? "");
      kept.push({
        index,
        messageId,
        inReplyTo: firstId(headers.get("in-reply-to")),
        references: allIds(headers.get("references")),
        from,
        subject,
        at: Number.isNaN(parsedAt) ? null : new Date(parsedAt).toISOString(),
        body: stripped.body,
        signature: parseSignature(stripped.signature),
        bodyEmpty: stripped.body === "",
      });
      } catch {
        failed.push(index);
      }
    });
    try {
      const threads = buildThreads(kept);
      return { kept, skipped, threads, failed, issue: null, counts: summarise({ kept, skipped, threads, failed }) };
    } catch {
      // Threading failed: keep every mail, one single-mail thread each.
      const threads = kept.map((m): MailThread => ({ mailIndexes: [m.index], basis: "single", subject: normaliseSubject(m.subject) }));
      return { kept, skipped, threads, failed, issue: "threading_error", counts: summarise({ kept, skipped, threads, failed }) };
    }
  } catch {
    return { kept: [], skipped: [], threads: [], failed: [], issue: "internal_error", counts: summarise({ kept: [], skipped: [], threads: [], failed: [] }) };
  }
}

/** Date header to epoch ms. A date with no zone is read as UTC so results do not depend on the host. */
function parseMailDate(value: string): number {
  const v = value.replace(/\([^)]*\)\s*$/, "").trim();
  const hasZone = /(?:[+-]\d{2}:?\d{2}|\b(?:GMT|UTC?|Z|[ECMP][SD]T))$/i.test(v);
  return Date.parse(hasZone ? v : `${v} UTC`);
}

// ---------- splitting ----------
const MBOX_FROM = /^From \S+ +(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ 0-3]\d \d{2}:\d{2}(?::\d{2})?(?: [A-Za-z]{3,4}| [+-]\d{4})? \d{4}$/;

function splitMbox(text: string): string[] {
  const out: string[] = [];
  let current: string[] | null = null;
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    // Only a real mbox From_ line separates messages, so "From the desk" in a body stays put.
    const isSeparator = MBOX_FROM.test(line);
    if (isSeparator) {
      if (current) out.push(current.join("\n"));
      current = [];
    } else if (current) {
      current.push(line.startsWith(">From ") ? line.slice(1) : line);
    }
  });
  if (current) out.push((current as string[]).join("\n"));
  return out.filter((m) => m.trim() !== "");
}

function splitMessage(raw: string): { headers: Map<string, string>; body: string } {
  const at = raw.indexOf("\n\n");
  const head = at === -1 ? raw : raw.slice(0, at);
  const body = at === -1 ? "" : raw.slice(at + 2);
  const headers = new Map<string, string>();
  let name: string | null = null;
  for (const line of head.split("\n")) {
    if (/^[ \t]/.test(line) && name) {
      headers.set(name, `${headers.get(name)} ${line.trim()}`);
      continue;
    }
    const m = /^([!-9;-~]+):[ \t]*(.*)$/.exec(line);
    if (!m) {
      name = null;
      continue;
    }
    name = m[1].toLowerCase();
    // The first occurrence wins; repeated headers are not merged.
    if (headers.has(name)) name = null;
    else headers.set(name, m[2]);
  }
  return { headers, body };
}

// ---------- header classification (AC-R6.4a) ----------
const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|mailer-daemon|postmaster)$/i;
const RECEIPT_LOCAL = /^(receipts?|billing|invoices?|payments?)$/i;
const RECEIPT_SUBJECT = /^(your )?(payment )?(receipt|invoice|order confirmation|payment confirmation|tax invoice)\b/i;

/** Returns why the mail is skipped, or null to keep it. Order: auto reply, newsletter, no-reply, receipt. */
export function classifyHeaders(headers: Map<string, string>, from: string | null, subject: string): SkipReason | null {
  const auto = (headers.get("auto-submitted") ?? "").trim().toLowerCase();
  const precedence = (headers.get("precedence") ?? "").trim().toLowerCase();
  if ((auto !== "" && auto !== "no") || precedence === "auto_reply" || headers.has("x-autoreply") || headers.has("x-autorespond")) {
    return "auto_reply";
  }
  if (headers.has("list-unsubscribe") || precedence === "bulk" || precedence === "list" || precedence === "junk") return "newsletter";
  const local = (from ? addressOf(from) : "").split("@")[0];
  if (NO_REPLY.test(local)) return "no_reply";
  // A receipt-looking sender or subject alone is not enough: people write "Invoice for the pilot". Needs an automation marker.
  if ((RECEIPT_LOCAL.test(local) || RECEIPT_SUBJECT.test(subject)) && hasAutomationMarker(headers)) return "receipt";
  return null;
}

const AUTOMATION_HEADER = /^(x-auto-response-suppress|feedback-id|list-id|x-mailgun-.*|x-ses-.*|x-sg-.*|x-campaign.*|x-mailchimp.*|x-postmark.*|x-mandrill.*|x-sendgrid.*|x-entity-ref-id)$/;
function hasAutomationMarker(headers: Map<string, string>): boolean {
  for (const name of headers.keys()) if (AUTOMATION_HEADER.test(name)) return true;
  return false;
}

function addressOf(from: string): string {
  const m = /<([^<>]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase();
}

// ---------- decoding ----------
function decodeWords(s: string): string {
  return s.replace(/=\?([\w-]+)\?([bBqQ])\?([^?]*)\?=/g, (whole, charset: string, enc: string, data: string) => {
    try {
      const bytes = enc.toLowerCase() === "b" ? fromBase64(data) : fromQuotedPrintable(data.replace(/_/g, " "));
      return decodeBytes(charset, bytes);
    } catch {
      return whole;
    }
  });
}

/** Decodes with the named charset; an unknown charset falls back to UTF-8. */
function decodeBytes(charset: string, bytes: Uint8Array): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s.replace(/\s+/g, ""));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function fromQuotedPrintable(s: string): Uint8Array {
  const joined = s.replace(/=\n/g, "");
  const bytes: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < joined.length; i++) {
    const hex = joined.slice(i + 1, i + 3);
    if (joined[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(...enc.encode(joined[i]));
    }
  }
  return Uint8Array.from(bytes);
}

function decodeBody(headers: Map<string, string>, body: string): string {
  const type = (headers.get("content-type") ?? "text/plain").toLowerCase();
  const boundary = /boundary="?([^";\s]+)"?/i.exec(headers.get("content-type") ?? "")?.[1];
  if (type.startsWith("multipart/") && boundary) {
    const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith("--"));
    const decoded = parts.map((p) => splitMessage(p.replace(/^\n/, ""))).map((p) => ({ type: (p.headers.get("content-type") ?? "text/plain").toLowerCase(), p }));
    // Preference: text/plain, nested multipart, text/html. A part that decodes to blank text is skipped, so an empty
    // text/plain beside a real HTML part falls back to the HTML.
    for (const kind of ["text/plain", "multipart/", "text/html"]) {
      for (const d of decoded.filter((x) => x.type.startsWith(kind))) {
        const text = decodeBody(d.p.headers, d.p.body);
        if (text.trim() !== "") return text;
      }
    }
    return "";
  }
  if (!type.startsWith("text/")) return "";
  const charset = /charset="?([\w-]+)"?/i.exec(headers.get("content-type") ?? "")?.[1] ?? "utf-8";
  const encoding = (headers.get("content-transfer-encoding") ?? "").trim().toLowerCase();
  let text = body;
  try {
    if (encoding === "base64") text = decodeBytes(charset, fromBase64(body));
    else if (encoding === "quoted-printable") text = decodeBytes(charset, fromQuotedPrintable(body));
  } catch {
    text = body;
  }
  return type.startsWith("text/html") ? htmlToText(text) : text;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Removes every blockquote with its content, nested ones included, in one linear scan with a depth counter (AC-R6.3a). An unclosed quote drops the rest. */
function dropBlockquotes(html: string): string {
  const tag = /<(\/?)blockquote\b[^>]*>/gi;
  let out = "";
  let last = 0;
  let depth = 0;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    if (m[1] === "") {
      if (depth === 0) out += html.slice(last, m.index);
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) last = m.index + m[0].length;
    } else {
      // A stray closing tag outside any quote is plain markup.
      out += html.slice(last, m.index);
      last = m.index + m[0].length;
    }
  }
  return depth === 0 ? out + html.slice(last) : out;
}

/** Quoted replies (blockquote) dropped, tags removed, block tags become line breaks, common entities decoded. */
function htmlToText(html: string): string {
  return dropBlockquotes(html)
    .replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, e: string) => {
      if (e[0] === "#") {
        const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      }
      return ENTITIES[e.toLowerCase()] ?? whole;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------- quoted replies and signatures (AC-R6.3a) ----------
const ORIGINAL = /^-{2,}\s*(original message|forwarded message)\s*-{2,}$/i;
const WROTE_END = /\bwrote:\s*$/i;
const WROTE_START = /^On .{3,}/;
const CLOSING = /^(thanks and regards|thanks & regards|thank you|many thanks|thanks|regards|warm regards|best regards|kind regards|best wishes|best|cheers|sincerely|yours sincerely|yours truly)[,.!]?\s*$/i;
const MAX_SIGNATURE_LINES = 8;

export function stripQuotedAndSignature(text: string): { body: string; signature: string } {
  let lines = text.split("\n");
  // Quoted reply header and everything after it.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const wroteHere = WROTE_START.test(line) && WROTE_END.test(line);
    const wroteWrapped = WROTE_START.test(line) && i + 1 < lines.length && WROTE_END.test(lines[i + 1].trim());
    if (ORIGINAL.test(line) || wroteHere || wroteWrapped) {
      lines = lines.slice(0, i);
      break;
    }
  }
  lines = lines.filter((l) => !l.startsWith(">"));

  // Signature: "-- " delimiter first, then a closing phrase followed by a short block.
  let signature: string[] = [];
  const delimiter = lines.findIndex((l) => l === "-- " || l === "--");
  if (delimiter !== -1) {
    signature = lines.slice(delimiter + 1);
    lines = lines.slice(0, delimiter);
  } else {
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - MAX_SIGNATURE_LINES - 1; i--) {
      if (CLOSING.test(lines[i].trim())) {
        const block = lines.slice(i + 1);
        // Text after "Thanks" that does not look like a signature stays in the body.
        if (looksLikeSignature(block)) {
          signature = block;
          lines = lines.slice(0, i + 1);
        }
        break;
      }
    }
  }
  return { body: lines.join("\n").trim(), signature: signature.join("\n").trim() };
}

/** A name-like first line (1 to 4 words, letters only, no closing punctuation), or a phone, title or organisation anywhere. */
function looksLikeSignature(block: string[]): boolean {
  const lines = block.map((l) => l.trim()).filter((l) => l !== "");
  if (lines.length === 0) return true;
  // Every word must start with a non-lowercase letter, so "See you on Friday" or "Let me know" is not a name.
  const nameLike = /^\p{L}[\p{L}.'-]*(?: \p{L}[\p{L}.'-]*){0,3}$/u.test(lines[0]) && lines[0].split(" ").every((w) => !/^\p{Ll}/u.test(w)) && !/[.!?]$/.test(lines[0].replace(/\b\p{L}\.$/u, "X"));
  return nameLike || (lines.some((l) => PHONE.test(l) || TITLE.test(l.split(/\s*[,|]\s*/)[0]) || ORG.test(l)) && lines.every((l) => l.length <= 80));
}

// ---------- signature rules (AC-R6.3b) ----------
const PHONE = /(?:\+?\d[\d\s().-]{8,}\d)/;
const TITLE = /\b(ceo|cto|cfo|coo|founder|co-founder|director|manager|head of|vice president|vp|president|partner|owner|consultant|engineer|architect|officer|lead|executive|associate|proprietor)\b/i;
const ORG = /\b(pvt\.?|ltd\.?|limited|inc\.?|llc|llp|corp\.?|corporation|company|co\.|technologies|solutions|industries|enterprises|labs|studio|group|associates)\b/i;

export function parseSignature(raw: string): Signature {
  const lines = raw.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  let title: string | null = null;
  let phone: string | null = null;
  let organisation: string | null = null;
  for (const line of lines) {
    const p = PHONE.exec(line);
    if (!phone && p && p[0].replace(/\D/g, "").length >= 10 && p[0].replace(/\D/g, "").length <= 15) {
      phone = p[0].trim();
      continue;
    }
    if (/@|^https?:|^www\./i.test(line)) continue;
    // "Title, Organisation" on one line gives both.
    const [first, ...rest] = line.split(/\s*[,|]\s*/);
    if (!title && TITLE.test(first)) {
      title = first;
      const org = rest.join(", ");
      if (!organisation && org && ORG.test(org)) organisation = org;
      continue;
    }
    if (!organisation && ORG.test(line) && !TITLE.test(line)) organisation = line;
  }
  const found = [title, phone, organisation].filter((v) => v !== null).length;
  return { title, phone, organisation, needsSignatureParse: lines.length > 0 && found < 2, raw: lines.join("\n") };
}

// ---------- threading (AC-R6.2) ----------
function firstId(v: string | undefined): string | null {
  return allIds(v)[0] ?? null;
}

function allIds(v: string | undefined): string[] {
  return (v ?? "").match(/<[^<>\s]+>/g) ?? [];
}

export function normaliseSubject(subject: string): string {
  let s = subject.trim();
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/^\s*(re|fwd?|aw|sv)\s*(\[\d+\])?\s*:\s*/i, "");
  }
  return s.replace(/\s+/g, " ").toLowerCase();
}

function buildThreads(mails: ParsedMail[]): MailThread[] {
  const parent = mails.map((_, i) => i);
  // Iterative with path compression: a long reply chain must not overflow the stack.
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    while (parent[i] !== root) {
      const next = parent[i];
      parent[i] = root;
      i = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };

  // Header links: any two mails that share or reference a Message-ID.
  const owner = new Map<string, number>();
  mails.forEach((m, i) => {
    if (m.messageId && !owner.has(m.messageId)) owner.set(m.messageId, i);
  });
  const linkedIds = new Map<string, number>();
  mails.forEach((m, i) => {
    for (const id of [m.inReplyTo, ...m.references]) {
      if (!id) continue;
      const known = owner.get(id);
      if (known !== undefined) union(i, known);
      // Two mails citing the same missing parent belong together.
      const earlier = linkedIds.get(id);
      if (earlier !== undefined) union(i, earlier);
      else linkedIds.set(id, i);
    }
  });

  const groups = new Map<number, number[]>();
  mails.forEach((_, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  });
  type Group = { members: number[]; joinedBySubject: boolean; lo: number; hi: number; dated: boolean };
  const time = (i: number) => (mails[i].at ? Date.parse(mails[i].at!) : null);
  const clusters: Group[] = [];
  for (const members of groups.values()) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const m of members) {
      const t = time(m);
      if (t !== null) {
        if (t < lo) lo = t;
        if (t > hi) hi = t;
      }
    }
    clusters.push({ members, joinedBySubject: false, lo, hi, dated: lo !== Infinity });
  }

  // Fallback: same normalised subject, nearest dated mails at most SUBJECT_WINDOW_MS apart.
  const bySubject = new Map<string, Group[]>();
  const merged: Group[] = [];
  for (const g of clusters) {
    const key = normaliseSubject(mails[g.members[0]].subject);
    if (key === "" || !g.dated) merged.push(g);
    else {
      const list = bySubject.get(key);
      if (list) list.push(g);
      else bySubject.set(key, [g]);
    }
  }
  for (const list of bySubject.values()) {
    list.sort((a, b) => a.lo - b.lo);
    let cur = list[0];
    for (let k = 1; k < list.length; k++) {
      const next = list[k];
      if (next.lo - cur.hi <= SUBJECT_WINDOW_MS) {
        for (const m of next.members) cur.members.push(m);
        cur.hi = Math.max(cur.hi, next.hi);
        cur.joinedBySubject = true;
      } else {
        merged.push(cur);
        cur = next;
      }
    }
    merged.push(cur);
  }

  const threads = merged.map((g): MailThread => {
    const ordered = [...g.members].sort((a, b) => {
      const ta = time(a);
      const tb = time(b);
      if (ta === null && tb === null) return a - b;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return ta - tb || a - b;
    });
    return {
      mailIndexes: ordered.map((i) => mails[i].index),
      basis: g.joinedBySubject ? "subject" : g.members.length > 1 ? "headers" : "single",
      subject: normaliseSubject(mails[ordered[0]].subject),
    };
  });
  return threads.sort((a, b) => a.mailIndexes[0] - b.mailIndexes[0]);
}
