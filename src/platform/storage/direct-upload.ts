// Direct browser uploads to S3 (CR-02 W3-L3, CR2-R37.1; CR-D10, OD-G option A). The storage API the upload routes, the
// Worker and live voice (W3-E10) use:
//
//   1. ticket():   the Web process checks the declared type and size against the purpose's rule and answers a presigned PUT
//                  for a fresh key `raw/<workspace>/<purpose>/<id>` (./raw-keys.ts). The URL signs the exact size and type and
//                  refuses to overwrite, and lasts at most 300 seconds.
//   2. The browser PUTs the file straight to the private bucket (./browser-upload.ts). The file never passes through the Web
//      process, so it never buffers an upload, and Postgres never stores its bytes.
//   3. received(): the Web process checks the key belongs to this workspace and purpose, and asks S3 (HEAD, then a ranged GET of
//                  the first bytes) for the size, the type and the first bytes, so the caller can sniff the content. A file
//                  over the limit or of a refused type is deleted at once.
//   4. read() / open() / uri(): the Worker reads the object with the purpose's size limit (or another AWS service reads its
//                  s3:// URI), and discard() deletes it when the work is done, whatever the outcome. The bucket's raw/ rule
//                  deletes anything left after 7 days.
//
// Without S3 (local development, tests, e2e and any site without a bucket) directUploadsFor() answers null and the routes keep
// their existing multipart path, so nothing changes where S3 is not configured.
import { randomUUID } from "node:crypto";
import { S3ObjectTooLarge, type StoragePort } from "../ports/index.ts";
import { MAX_PRESIGN_SECONDS, type OpenedObject, type S3Storage } from "./s3.ts";
import { isRawKeyOf, parseRawKey, rawKey, type UploadPurpose } from "./raw-keys.ts";

/** A ticket lasts this long; the browser starts the PUT right after it gets one. */
export const TICKET_SECONDS = MAX_PRESIGN_SECONDS;
/** How many first bytes received() reads for content sniffing (enough for zip, JPEG, PNG, HEIC, WebM, Ogg and MP4 headers). */
export const SNIFF_BYTES = 64;
/** A ticket request body is a few fields; anything longer is refused before it is parsed. */
export const TICKET_BODY_LIMIT = 1024;

/** The rule of one purpose, set by the module that reads the upload (its size limit and the types it accepts). */
export interface UploadRule {
  purpose: UploadPurpose;
  /** Largest accepted size in bytes. */
  maxBytes: number;
  /** Accepted Content-Types, lower case, without parameters. The browser declares one; the reader still sniffs the bytes. */
  contentTypes: readonly string[];
}

/** What the browser sends to ask for a ticket. */
export interface TicketRequest {
  contentType: string;
  sizeBytes: number;
}

export interface UploadTicket {
  key: string;
  url: string;
  method: "PUT";
  /** Send exactly these headers with the PUT: they are signed. */
  headers: Record<string, string>;
  expiresSeconds: number;
  sizeBytes: number;
}

/** Fixed refusal codes; each route maps them to its own words. */
export type TicketRefusal = "empty" | "too_large" | "type";
export type ReceiveRefusal = "foreign" | "missing" | "empty" | "too_large" | "type" | "size_mismatch";

export type TicketAnswer = { ok: true; ticket: UploadTicket } | { ok: false; code: TicketRefusal };
export type ReceivedAnswer =
  | { ok: true; key: string; sizeBytes: number; contentType: string; firstBytes: Uint8Array }
  | { ok: false; code: ReceiveRefusal };
export type ReadAnswer = { ok: true; bytes: Uint8Array } | { ok: false; code: "foreign" | "missing" | "too_large" };

export interface DirectUploads {
  /** The https origin the browser PUTs to: the upload pages' connect-src must allow it. */
  readonly origin: string;
  ticket(workspaceId: string, rule: UploadRule, req: TicketRequest): Promise<TicketAnswer>;
  /** After the browser's PUT: size, type and first bytes of the object, checked against the rule. */
  received(workspaceId: string, rule: UploadRule, key: unknown, expect?: { sizeBytes?: number }): Promise<ReceivedAnswer>;
  /** The whole object, never more than the rule's maxBytes. */
  read(workspaceId: string, rule: UploadRule, key: unknown): Promise<ReadAnswer>;
  /** The object as a stream (for example a card photo shown to a member), refused past maxBytes; null when gone or foreign. */
  open(workspaceId: string, rule: UploadRule, key: unknown): Promise<OpenedObject | null>;
  /** `s3://<bucket>/<key>` for another AWS service (Amazon Transcribe reads the voice note there, W3-E10); null when foreign. */
  uri(workspaceId: string, rule: UploadRule, key: unknown): string | null;
  /**
   * Server-side PUT under a fresh raw key of this workspace and purpose, for bytes the Web or Worker already holds (for example a
   * voice note kept in Postgres before W3-L3, staged for Amazon Transcribe). Refuses bytes over the rule's limit.
   */
  stage(workspaceId: string, rule: UploadRule, bytes: Uint8Array, contentType: string): Promise<{ ok: true; key: string } | { ok: false; code: "empty" | "too_large" | "type" }>;
  /** Deletes the object. A key that is not a raw upload key is ignored; an object already gone is fine. */
  discard(key: unknown): Promise<void>;
}

export interface DirectUploadOptions {
  newId?: () => string;
  ticketSeconds?: number;
}

/** A Content-Type as the rule compares it: lower case, parameters and spaces removed. */
export const normaliseType = (t: unknown): string => (typeof t === "string" ? t.split(";")[0]!.trim().toLowerCase() : "");

const allowed = (rule: UploadRule, type: string): boolean => rule.contentTypes.includes(type);
const isSize = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);

/**
 * Parses a ticket request body (`{ "contentType": "image/jpeg", "sizeBytes": 123456 }`), or null when it is not that shape.
 * Callers check the body length (TICKET_BODY_LIMIT) first.
 */
export function parseTicketRequest(body: unknown): TicketRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const o = body as Record<string, unknown>;
  const contentType = normaliseType(o.contentType);
  if (contentType === "" || contentType.length > 255 || !isSize(o.sizeBytes)) return null;
  return { contentType, sizeBytes: o.sizeBytes };
}

/**
 * Reads a ticket request's JSON body for a route: refuses a missing or oversize Content-Length before reading, then a body
 * that is not a JSON object. Answers the parsed object, or a fixed code the route maps to its words.
 */
export async function readTicketBody(req: Pick<Request, "headers" | "text">): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; code: "too_large" | "invalid" }> {
  const length = Number(req.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length < 2) return { ok: false, code: "invalid" };
  if (length > TICKET_BODY_LIMIT) return { ok: false, code: "too_large" };
  const text = await req.text();
  if (text.length > TICKET_BODY_LIMIT) return { ok: false, code: "too_large" };
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? { ok: true, body: v as Record<string, unknown> } : { ok: false, code: "invalid" };
  } catch {
    return { ok: false, code: "invalid" };
  }
}

export function createDirectUploads(storage: S3Storage, opts: DirectUploadOptions = {}): DirectUploads {
  const newId = opts.newId ?? randomUUID;
  const ticketSeconds = Math.min(opts.ticketSeconds ?? TICKET_SECONDS, MAX_PRESIGN_SECONDS);
  const discard = async (key: unknown): Promise<void> => {
    if (parseRawKey(key) === null) return;
    await storage.delete(key as string);
  };
  // Cleanup after a refusal must not hide the refusal: a failed delete is left to the bucket's raw/ lifecycle rule.
  const discardQuietly = (key: string): Promise<void> => discard(key).catch(() => undefined);

  return {
    origin: storage.origin,

    async ticket(workspaceId, rule, req) {
      if (!isSize(req.sizeBytes) || req.sizeBytes < 1) return { ok: false, code: "empty" };
      if (req.sizeBytes > rule.maxBytes) return { ok: false, code: "too_large" };
      const contentType = normaliseType(req.contentType);
      if (!allowed(rule, contentType)) return { ok: false, code: "type" };
      const key = rawKey(workspaceId, rule.purpose, newId());
      const p = await storage.presignUpload({ key, contentType, sizeBytes: req.sizeBytes, expiresSeconds: ticketSeconds });
      return { ok: true, ticket: { key, url: p.url, method: p.method, headers: p.headers, expiresSeconds: p.expiresSeconds, sizeBytes: req.sizeBytes } };
    },

    async received(workspaceId, rule, key, expect) {
      if (!isRawKeyOf(key, workspaceId, rule.purpose)) return { ok: false, code: "foreign" };
      const info = await storage.head(key);
      if (!info) return { ok: false, code: "missing" };
      if (info.sizeBytes === 0) {
        await discardQuietly(key);
        return { ok: false, code: "empty" };
      }
      if (info.sizeBytes > rule.maxBytes) {
        await discardQuietly(key);
        return { ok: false, code: "too_large" };
      }
      if (!allowed(rule, info.contentType)) {
        await discardQuietly(key);
        return { ok: false, code: "type" };
      }
      if (expect?.sizeBytes !== undefined && expect.sizeBytes !== info.sizeBytes) return { ok: false, code: "size_mismatch" };
      const firstBytes = (await storage.peek(key, SNIFF_BYTES)) ?? new Uint8Array(0);
      return { ok: true, key, sizeBytes: info.sizeBytes, contentType: info.contentType, firstBytes };
    },

    async read(workspaceId, rule, key) {
      if (!isRawKeyOf(key, workspaceId, rule.purpose)) return { ok: false, code: "foreign" };
      try {
        const bytes = await storage.get(key, { maxBytes: rule.maxBytes });
        return bytes ? { ok: true, bytes } : { ok: false, code: "missing" };
      } catch (e) {
        if (e instanceof S3ObjectTooLarge) return { ok: false, code: "too_large" };
        throw e;
      }
    },

    async open(workspaceId, rule, key) {
      if (!isRawKeyOf(key, workspaceId, rule.purpose)) return null;
      try {
        return await storage.open(key, { maxBytes: rule.maxBytes });
      } catch (e) {
        if (e instanceof S3ObjectTooLarge) return null;
        throw e;
      }
    },

    uri(workspaceId, rule, key) {
      return isRawKeyOf(key, workspaceId, rule.purpose) ? storage.uri(key) : null;
    },

    async stage(workspaceId, rule, bytes, contentType) {
      if (bytes.length === 0) return { ok: false, code: "empty" };
      if (bytes.length > rule.maxBytes) return { ok: false, code: "too_large" };
      const type = normaliseType(contentType);
      if (!allowed(rule, type)) return { ok: false, code: "type" };
      const key = rawKey(workspaceId, rule.purpose, newId());
      await storage.put(key, bytes, type);
      return { ok: true, key };
    },

    discard,
  };
}

const isS3 = (s: StoragePort): s is S3Storage => s.kind === "s3" && typeof (s as Partial<S3Storage>).presignUpload === "function";

/**
 * Direct uploads on the storage port that selectPorts chose, or null when it is not S3 (the Simulator, which holds objects in
 * one process's memory and so cannot carry a file from the browser to the Worker). Null means: keep the multipart path.
 */
export function directUploadsFor(storage: StoragePort | null | undefined, opts?: DirectUploadOptions): DirectUploads | null {
  return storage && isS3(storage) ? createDirectUploads(storage, opts) : null;
}
