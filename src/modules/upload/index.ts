// Upload_Service (AC-R29.1, AC-R29.2, AC-R29.3, AC-R29.4, AC-R29.5a, AC-R29.7, AC-R29.8, AC-R41.2).
// Pure logic over the StoragePort: the browser PUTs to a short-lived presigned URL, the Worker later calls process().
// Mail and chats are read only from files the user uploads (AC-R41.2): nothing here connects to a live account.
import { createHash, randomUUID } from "node:crypto";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { StoragePort } from "../../platform/ports/index.ts";
import { S3ObjectTooLarge } from "../../platform/ports/index.ts";
import { MAX_TXT_BYTES } from "../import-whatsapp/index.ts";

export type UploadKind = "whatsapp" | "mbox" | "image";
/** "eml" is one mail (RFC 822 headers, no mbox "From " line); the Mailbox_Importer reads it as a mailbox of one message. */
export type Sniffed = "zip" | "text" | "mbox" | "eml" | "jpeg" | "png" | "heic" | "unknown";

const MB = 1024 * 1024;
/** AC-R29.1. The WhatsApp limit is the parser's own limit, so the two cannot drift apart. */
export const SIZE_LIMITS: Record<UploadKind, number> = { whatsapp: MAX_TXT_BYTES, mbox: 200 * MB, image: 10 * MB };
const KIND_LABEL: Record<UploadKind, string> = { whatsapp: "WhatsApp export", mbox: "mailbox export", image: "image" };

/** AC-R29.2: how long a presigned upload URL works. */
export const URL_TTL_SECONDS = 300;

/** AC-R29.8, shown before a chat or mailbox export is sent. */
export const RESPONSIBILITY_NOTICE =
  "You are responsible for the personal data of other people in what you upload. Upload only chats and mail you have the right to use.";

// Zip safety limits (AC-R29.4).
export const ZIP_MAX_ENTRIES = 10_000;
export const ZIP_MAX_TOTAL_BYTES = 1024 * MB;
export const ZIP_MAX_RATIO = 100;
const ZIP_RATIO_FLOOR = 1 * MB;

/** Every code the Upload_Service refuses with. Each one has plain-words text in IMPORT_ERRORS (CR1-R6.3). */
export const REFUSAL_CODES = [
  "too_large",
  "empty",
  "unsupported_type",
  "type_mismatch",
  "heic_unsupported",
  "zip_unreadable",
  "zip_path_traversal",
  "zip_expansion_bomb",
  "zip64_unsupported",
  "unknown_file",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];

export interface Refusal {
  ok: false;
  code: RefusalCode;
  reason: string;
}

const refuse = (code: RefusalCode, reason: string): Refusal => ({ ok: false, code, reason });

const limitText = (kind: UploadKind): string => `${SIZE_LIMITS[kind] / MB} MB`;
const tooLarge = (kind: UploadKind): Refusal => refuse("too_large", `This file is over the ${limitText(kind)} limit for a ${KIND_LABEL[kind]}. Split it or export a shorter period.`);

// ---------- sniffing (AC-R29.3): the declared type and the file name are never trusted ----------

const startsWith = (b: Uint8Array, sig: number[], at = 0): boolean => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

const MAIL_HEAD_BYTES = 64 * 1024;
// Headers that open a mail (RFC 5322 section 3.6). Two of them in the leading header block mark a single mail file.
const MAIL_HEADERS = new Set(["from", "date", "subject", "message-id", "mime-version", "to"]);
// A field name is printable ASCII without the colon (RFC 5322 ftext); obsolete syntax allows blanks before the colon.
const HEADER_FIELD = /^([\x21-\x39\x3b-\x7e]+)[ \t]*:/;

/**
 * True when the text opens with an RFC 822 header block (field lines and folded continuation lines up to the first blank line)
 * that holds at least two of the usual mail headers. `truncated` drops the last line, which may be cut at the sniffing edge.
 */
function looksLikeMail(text: string, truncated: boolean): boolean {
  const lines = text.split(/\r\n|\r|\n/);
  if (truncated) lines.pop();
  const seen = new Set<string>();
  for (const [i, line] of lines.entries()) {
    if (line === "") break;
    if (/^[ \t]/.test(line)) {
      if (i === 0) return false;
      continue;
    }
    const field = HEADER_FIELD.exec(line);
    if (!field) return false;
    const name = field[1].toLowerCase();
    if (MAIL_HEADERS.has(name)) seen.add(name);
  }
  return seen.size >= 2;
}

export function sniff(bytes: Uint8Array): Sniffed {
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return "zip";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = new TextDecoder("latin1").decode(bytes.subarray(8, 12));
    if (["heic", "heix", "mif1", "msf1", "heim", "heis"].includes(brand)) return "heic";
    return "unknown";
  }
  // Text: no NUL byte in the first 8 KB. Mail is recognised before the UTF-8 check: its headers are ASCII, and its bodies may
  // be in an 8-bit charset such as windows-1252 that the Mailbox_Importer decodes itself (CR1-R6.2). Other text must be valid
  // UTF-8. A UTF-8 or UTF-16 byte order mark is allowed.
  const head = bytes.subarray(0, 8192);
  if (head.length > 0 && !head.includes(0)) {
    // Up to 64 KB for the mail check: trace and signature headers (Received, DKIM, ARC) often fill the first 8 KB.
    const bom = startsWith(bytes, [0xef, 0xbb, 0xbf]) ? 3 : 0;
    const start = new TextDecoder("latin1").decode(bytes.subarray(bom, MAIL_HEAD_BYTES)); // one character per byte
    if (/^From \S+ /.test(start)) return "mbox";
    if (looksLikeMail(start, bytes.length > MAIL_HEAD_BYTES)) return "eml";
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: head.length < bytes.length });
      return "text";
    } catch {
      return "unknown";
    }
  }
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return "text";
  return "unknown";
}

const ALLOWED: Record<UploadKind, Sniffed[]> = {
  whatsapp: ["zip", "text"],
  mbox: ["mbox", "eml"],
  image: ["jpeg", "png"],
};

// ---------- zip inspection (AC-R29.4): central directory only, nothing is inflated ----------

interface ZipEntry {
  name: string;
  csize: number;
  usize: number;
}

const ZIP64 = Symbol("zip64");

function listZip(b: Uint8Array): ZipEntry[] | typeof ZIP64 | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) return ZIP64;
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) return null;
    const csize = v.getUint32(p + 20, true);
    const usize = v.getUint32(p + 24, true);
    if (csize === 0xffffffff || usize === 0xffffffff) return ZIP64;
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    if (p + 46 + nameLen > b.length) return null;
    out.push({ name: new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen)), csize, usize });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export function isUnsafePath(name: string): boolean {
  const n = name.replace(/\\/g, "/");
  return n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.includes("\0") || n.split("/").includes("..");
}

export function inspectZip(bytes: Uint8Array): { ok: true } | Refusal {
  const entries = listZip(bytes);
  if (entries === ZIP64) return refuse("zip64_unsupported", "This .zip uses the zip64 format for very large archives, which we do not read. Export the chat without media or a shorter period.");
  if (!entries) return refuse("zip_unreadable", "The .zip could not be read. Export the chat again and upload the new file.");
  const bad = entries.find((e) => isUnsafePath(e.name));
  if (bad) return refuse("zip_path_traversal", "Rejected: the .zip holds a file path that points outside its own folder, which is how a malicious archive overwrites other files.");
  const bomb = (why: string) => refuse("zip_expansion_bomb", `Rejected: the .zip would expand far beyond its size (${why}), which is how an expansion bomb exhausts memory.`);
  if (entries.length > ZIP_MAX_ENTRIES) return bomb(`more than ${ZIP_MAX_ENTRIES} files`);
  let total = 0;
  for (const e of entries) {
    total += e.usize;
    if (e.name.toLowerCase().endsWith(".txt") && e.usize > MAX_TXT_BYTES) return bomb(`a text file over ${MAX_TXT_BYTES / MB} MB`);
    if (e.usize > ZIP_RATIO_FLOOR && e.usize > e.csize * ZIP_MAX_RATIO) return bomb(`one file grows more than ${ZIP_MAX_RATIO} times`);
  }
  if (total > ZIP_MAX_TOTAL_BYTES) return bomb(`more than ${ZIP_MAX_TOTAL_BYTES / MB} MB in total`);
  return { ok: true };
}

/** Everything the Worker checks on received bytes, in order: size, content type, then zip contents. */
export function inspect(kind: UploadKind, bytes: Uint8Array): { ok: true; sniffed: Sniffed } | Refusal {
  if (bytes.length > SIZE_LIMITS[kind]) return tooLarge(kind);
  if (bytes.length === 0) return refuse("empty", "The file is empty.");
  const sniffed = sniff(bytes);
  if (sniffed === "heic") return refuse("heic_unsupported", "This photo is HEIC and could not be read. Upload a JPEG or PNG.");
  if (!ALLOWED[kind].includes(sniffed)) {
    return refuse(
      sniffed === "unknown" ? "unsupported_type" : "type_mismatch",
      `The content of this file is ${sniffed === "unknown" ? "not a type we read" : sniffed === "eml" ? "a single mail" : `a ${sniffed} file`}, which is not a valid ${KIND_LABEL[kind]}. The name and declared type were ignored.`,
    );
  }
  if (sniffed === "zip") {
    const z = inspectZip(bytes);
    if (!z.ok) return z;
  }
  return { ok: true, sniffed };
}

// ---------- idempotency (AC-R29.7) ----------

export interface UploadHashStore {
  /**
   * Atomically claims the hash for the Workspace as pending, with a lease. Returns false when the hash is done or another
   * claim still holds its lease. A claim whose lease ran out (a crashed Worker) can be taken again.
   * Postgres: unique (workspace_id, content_hash) plus state and lease_until columns.
   */
  markIfNew(workspaceId: string, contentHash: string): Promise<boolean>;
  /** The import finished: the hash stays recorded for good. */
  complete(workspaceId: string, contentHash: string): Promise<void>;
  /** Forgets the hash so a failed import can be retried. */
  unmark(workspaceId: string, contentHash: string): Promise<void>;
}

export const HASH_LEASE_MS = 15 * 60 * 1000;

export function createInMemoryUploadHashStore(opts: { now?: () => number; leaseMs?: number } = {}): UploadHashStore {
  const now = opts.now ?? Date.now;
  const lease = opts.leaseMs ?? HASH_LEASE_MS;
  // null means done; a number is the lease expiry of a pending claim.
  const seen = new Map<string, number | null>();
  return {
    async markIfNew(ws, h) {
      const k = `${ws}|${h}`;
      if (seen.has(k)) {
        const until = seen.get(k);
        if (until === null || until! > now()) return false;
      }
      seen.set(k, now() + lease);
      return true;
    },
    async complete(ws, h) {
      seen.set(`${ws}|${h}`, null);
    },
    async unmark(ws, h) {
      seen.delete(`${ws}|${h}`);
    },
  };
}

export const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

// ---------- service ----------

export interface UploadRequest {
  kind: UploadKind;
  /** Declared size in bytes. Checked here for a fast refusal and again on the received bytes. */
  sizeBytes: number;
  /** Declared type and file name are recorded by the caller but never used to decide what the file is. */
  declaredType?: string;
}

export type UploadTicket = { ok: true; key: string; url: string; expiresSeconds: number; notice: string | null } | Refusal;

export type ProcessResult<T> =
  | { ok: true; duplicate: false; contentHash: string; sniffed: Sniffed; result: T }
  | { ok: true; duplicate: true; contentHash: string }
  | Refusal;

export interface UploadService {
  /** AC-R29.1 and AC-R29.2: refuse an oversize file, otherwise return a short-lived presigned PUT URL. */
  requestUpload(req: UploadRequest, ctx: WorkspaceContext): Promise<UploadTicket>;
  /**
   * AC-R29.3 to AC-R29.7: reads the stored file, sniffs and inspects it, skips a repeat by content hash, runs `handle`,
   * and deletes the raw file whatever the outcome (AC-R29.5a).
   */
  process<T>(key: string, kind: UploadKind, ctx: WorkspaceContext, handle: (bytes: Uint8Array, info: { contentHash: string; sniffed: Sniffed }) => Promise<T>): Promise<ProcessResult<T>>;
}

export interface UploadDeps {
  storage: StoragePort;
  hashes: UploadHashStore;
  newId?: () => string;
  ttlSeconds?: number;
  /** Called when deleting the raw file fails, so a sweep can retry it. The import result is kept either way. */
  onDeleteFailed?: (key: string, error: unknown) => void | Promise<void>;
}

export function createUploadService(deps: UploadDeps): UploadService {
  const newId = deps.newId ?? randomUUID;
  const ttl = deps.ttlSeconds ?? URL_TTL_SECONDS;
  const prefix = (ws: string): string => `${ws}/`;
  return {
    async requestUpload(req, ctx) {
      if (!(req.kind in SIZE_LIMITS)) return refuse("unsupported_type", "This kind of file is not accepted.");
      if (!Number.isFinite(req.sizeBytes) || req.sizeBytes <= 0) return refuse("empty", "The file is empty.");
      if (req.sizeBytes > SIZE_LIMITS[req.kind]) return tooLarge(req.kind);
      const key = `${ctx.workspaceId}/${newId()}`;
      // The content type is fixed by the kind, not taken from the browser.
      const url = await deps.storage.presignPut(key, "application/octet-stream", ttl);
      return { ok: true, key, url, expiresSeconds: ttl, notice: req.kind === "image" ? null : RESPONSIBILITY_NOTICE };
    },

    async process(key, kind, ctx, handle) {
      // A key from another Workspace is never read.
      if (!key.startsWith(prefix(ctx.workspaceId))) return refuse("unknown_file", "That upload does not belong to this Workspace.");
      let marked: string | null = null;
      try {
        let bytes: Uint8Array | null;
        try {
          bytes = await deps.storage.get(key, { maxBytes: SIZE_LIMITS[kind] });
        } catch (e) {
          if (e instanceof S3ObjectTooLarge) return tooLarge(kind);
          throw e;
        }
        if (!bytes) return refuse("unknown_file", "The uploaded file was not found. Upload it again.");
        const checked = inspect(kind, bytes);
        if (!checked.ok) return checked;
        const contentHash = sha256Hex(bytes);
        if (!(await deps.hashes.markIfNew(ctx.workspaceId, contentHash))) return { ok: true, duplicate: true, contentHash };
        marked = contentHash;
        const result = await handle(bytes, { contentHash, sniffed: checked.sniffed });
        await deps.hashes.complete(ctx.workspaceId, contentHash); // success: the hash stays recorded
        marked = null;
        return { ok: true, duplicate: false, contentHash, sniffed: checked.sniffed, result };
      } finally {
        try {
          if (marked) await deps.hashes.unmark(ctx.workspaceId, marked);
        } finally {
          // A failed delete must not replace the result: hand the key to a retry sweep instead (AC-R29.5a).
          try {
            await deps.storage.delete(key);
          } catch (e) {
            await deps.onDeleteFailed?.(key, e);
          }
        }
      }
    },
  };
}
