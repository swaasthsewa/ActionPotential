// S3 StoragePort adapter without the AWS SDK. AC-R28.1a, AC-R29.1, AC-R29.5a; CR-02 W3-L3 (CR2-R37.1).
// SigV4 is done with node:crypto. Not run against real S3 (no network here); the presign path is checked against the
// AWS documented example in tests/unit/s3-storage.test.ts.
// W3-L3 adds what browser uploads and the Worker need (./direct-upload.ts): a presigned PUT that signs the exact size and type
// and refuses to overwrite (If-None-Match), HEAD, a ranged read of the first bytes, a streamed read with a size limit, a
// server-side PUT and the object's s3:// URI (for Amazon Transcribe, W3-E10).
import { createHash, createHmac } from "node:crypto";
import { systemNow } from "../clock/index.ts";
import { S3ObjectTooLarge, type StoragePort } from "../ports/index.ts";

export const MAX_PRESIGN_SECONDS = 300; // matches URL_TTL_SECONDS in the upload module

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}
export type CredentialSource = S3Credentials | (() => Promise<S3Credentials>);

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: Uint8Array<ArrayBuffer>; signal?: AbortSignal }) => Promise<Response>;

export interface S3Options {
  region: string;
  bucket: string;
  credentials: CredentialSource;
  /** Override for tests or S3-compatible endpoints. Default `<bucket>.s3.<region>.amazonaws.com`. */
  host?: string;
  fetch?: FetchLike;
  now?: () => Date;
  /** Per-request timeout for GET and DELETE, body read included. Default 30 seconds. */
  timeoutMs?: number;
}

export class S3Error extends Error {
  readonly status: number;
  constructor(op: string, status: number) {
    super(`S3 ${op} failed with status ${status}`); // never includes the URL, headers or keys
    this.name = "S3Error";
    this.status = status;
  }
}

// Defined beside StoragePort so callers depend on the port only; re-exported for existing importers.
export { S3ObjectTooLarge };

const sha256 = (s: string | Uint8Array): string => createHash("sha256").update(s).digest("hex");
const hmac = (key: string | Buffer, data: string): Buffer => createHmac("sha256", key).update(data).digest();
const EMPTY_SHA256 = sha256("");

/** RFC 3986 encoding as SigV4 requires (also encodes ! ' ( ) *). */
const enc = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** Refuses "." and ".." segments: fetch normalises them away, so the signed path would differ from the one requested. */
const encPath = (key: string): string => {
  const parts = key.split("/");
  if (parts.some((p) => p === "." || p === "..")) throw new Error("invalid storage key");
  return "/" + parts.map(enc).join("/");
};

const amzDate = (d: Date): string => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

function signingKey(secret: string, date: string, region: string): Buffer {
  return hmac(hmac(hmac(hmac("AWS4" + secret, date), region), "s3"), "aws4_request");
}

function canonicalQuery(q: Record<string, string>): string {
  return Object.keys(q)
    .map((k) => [enc(k), enc(q[k]!)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

export interface PresignInput {
  method: string;
  host: string;
  path: string; // already encoded
  region: string;
  credentials: S3Credentials;
  now: Date;
  expiresSeconds: number;
  signedHeaders: Record<string, string>; // lower-case names; host is added
}

/** SigV4 query-string presign. Exported for the documented-vector test; callers use createS3Storage. */
export function presignUrl(i: PresignInput): string {
  const stamp = amzDate(i.now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${i.region}/s3/aws4_request`;
  const headers: Record<string, string> = { ...i.signedHeaders, host: i.host };
  const names = Object.keys(headers).sort();
  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${i.credentials.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(i.expiresSeconds),
    "X-Amz-SignedHeaders": names.join(";"),
  };
  if (i.credentials.sessionToken) query["X-Amz-Security-Token"] = i.credentials.sessionToken;
  const cq = canonicalQuery(query);
  const canonical = [i.method, i.path, cq, names.map((n) => `${n}:${headers[n]!.trim()}\n`).join(""), names.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  const signature = createHmac("sha256", signingKey(i.credentials.secretAccessKey, date, i.region)).update(toSign).digest("hex");
  return `https://${i.host}${i.path}?${cq}&X-Amz-Signature=${signature}`;
}

/**
 * Header-signed request (Authorization header) for server-side S3 calls. `payloadHash` is the SHA-256 of the body (the empty
 * body's for GET, HEAD and DELETE); `extra` headers (lower-case names) are signed too.
 */
function signRequest(method: string, host: string, path: string, region: string, c: S3Credentials, now: Date, payloadHash = EMPTY_SHA256, extra: Record<string, string> = {}): Record<string, string> {
  const stamp = amzDate(now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const headers: Record<string, string> = { ...extra, host, "x-amz-content-sha256": payloadHash, "x-amz-date": stamp };
  if (c.sessionToken) headers["x-amz-security-token"] = c.sessionToken;
  const names = Object.keys(headers).sort();
  const canonical = [method, path, "", names.map((n) => `${n}:${headers[n]!.trim()}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  const signature = createHmac("sha256", signingKey(c.secretAccessKey, date, region)).update(toSign).digest("hex");
  const { host: _h, ...send } = headers;
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

/**
 * Header-signed SigV4 request with a body, for non-S3 services (Bedrock). `path` is the path as sent on the wire (already
 * encoded); the canonical path encodes it once more, as every service except S3 requires.
 */
export function signJsonRequest(i: {
  service: string; host: string; path: string; body: string; region: string; credentials: S3Credentials; now: Date;
}): Record<string, string> {
  const stamp = amzDate(i.now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${i.region}/${i.service}/aws4_request`;
  const payloadHash = sha256(i.body);
  const headers: Record<string, string> = { "content-type": "application/json", host: i.host, "x-amz-date": stamp };
  if (i.credentials.sessionToken) headers["x-amz-security-token"] = i.credentials.sessionToken;
  const names = Object.keys(headers).sort();
  const canonicalPath = "/" + i.path.split("/").slice(1).map(enc).join("/");
  const canonical = ["POST", canonicalPath, "", names.map((n) => `${n}:${headers[n]}\n`).join(""), names.join(";"), payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + i.credentials.secretAccessKey, date), i.region), i.service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  const { host: _h, ...send } = headers;
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${i.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

/** A presigned browser PUT: the URL and the headers the browser must send exactly as given (they are signed). */
export interface PresignedUpload {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresSeconds: number;
}

/** What HEAD says about an object. */
export interface ObjectInfo {
  sizeBytes: number;
  /** The Content-Type it was stored with, lower case without parameters; "" when S3 gave none. */
  contentType: string;
}

/** An object opened for reading as a stream (the body is not read yet). */
export interface OpenedObject extends ObjectInfo {
  body: ReadableStream<Uint8Array>;
}

/** Largest single PUT S3 accepts (5 GiB); anything above needs a multipart upload, which this adapter does not offer. */
export const MAX_PUT_BYTES = 5 * 1024 ** 3;

export interface S3Storage extends StoragePort {
  readonly kind: "s3";
  readonly bucket: string;
  readonly region: string;
  /** The https origin browsers PUT to (`https://<host>`), for the page's connect-src and the bucket's CORS rule. */
  readonly origin: string;
  /** Like get, but refuses (S3ObjectTooLarge) once the object is known to exceed maxBytes, before reading it all. */
  get(key: string, opts?: { maxBytes?: number }): Promise<Uint8Array | null>;
  /**
   * A presigned PUT for one browser upload. It signs the Content-Type, the exact Content-Length (S3 refuses any other size)
   * and `If-None-Match: *` (S3 refuses to replace an object that exists, so a URL cannot overwrite a file already checked).
   * The expiry is clamped to 1 to MAX_PRESIGN_SECONDS.
   */
  presignUpload(i: { key: string; contentType: string; sizeBytes: number; expiresSeconds: number }): Promise<PresignedUpload>;
  /** Size and type of an object, or null when there is none. */
  head(key: string): Promise<ObjectInfo | null>;
  /** The first `bytes` bytes (a ranged GET), for content sniffing without reading the object; null when there is none. */
  peek(key: string, bytes: number): Promise<Uint8Array | null>;
  /** Opens an object as a stream; refuses (S3ObjectTooLarge) when its Content-Length passes maxBytes. Null when there is none. */
  open(key: string, opts?: { maxBytes?: number }): Promise<OpenedObject | null>;
  /** Server-side PUT of a whole body (for example audio staged for Amazon Transcribe). */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** `s3://<bucket>/<key>`, the media URI other AWS services read. */
  uri(key: string): string;
}

/** The Content-Type S3 returned, lower case and without parameters. */
const typeOf = (res: Response): string => (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
const lengthOf = (res: Response): number => {
  const n = Number(res.headers.get("content-length"));
  return Number.isSafeInteger(n) && n >= 0 ? n : Number.NaN;
};
/** A Content-Type the adapter will sign or send: a type/subtype token with no parameters and no line breaks. */
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const checkType = (t: string): string => {
  if (!CONTENT_TYPE.test(t)) throw new Error("invalid content type");
  return t;
};

export function createS3Storage(opts: S3Options): S3Storage {
  const host = opts.host ?? `${opts.bucket}.s3.${opts.region}.amazonaws.com`;
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const now = opts.now ?? systemNow;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const creds = async (): Promise<S3Credentials> => (typeof opts.credentials === "function" ? opts.credentials() : opts.credentials);

  async function send(method: "GET" | "DELETE" | "HEAD", key: string, unsigned: Record<string, string> = {}): Promise<Response> {
    const path = encPath(key);
    const headers = signRequest(method, host, path, opts.region, await creds(), now());
    // A Range header need not be signed; S3 accepts unsigned headers that are not x-amz-*.
    return doFetch(`https://${host}${path}`, { method, headers: { ...headers, ...unsigned }, signal: AbortSignal.timeout(timeoutMs) });
  }
  const clampExpiry = (s: number): number => Math.max(1, Math.min(Math.floor(s), MAX_PRESIGN_SECONDS));

  return {
    kind: "s3",
    bucket: opts.bucket,
    region: opts.region,
    origin: `https://${host}`,

    async presignPut(key, contentType, expiresSeconds) {
      const expires = clampExpiry(expiresSeconds);
      return presignUrl({
        method: "PUT",
        host,
        path: encPath(key),
        region: opts.region,
        credentials: await creds(),
        now: now(),
        expiresSeconds: expires,
        signedHeaders: { "content-type": contentType },
      });
    },

    async presignUpload(i) {
      if (!Number.isSafeInteger(i.sizeBytes) || i.sizeBytes < 1 || i.sizeBytes > MAX_PUT_BYTES) throw new Error("invalid upload size");
      const expires = clampExpiry(i.expiresSeconds);
      const headers = { "content-type": checkType(i.contentType), "if-none-match": "*" };
      const url = presignUrl({
        method: "PUT",
        host,
        path: encPath(i.key),
        region: opts.region,
        credentials: await creds(),
        now: now(),
        expiresSeconds: expires,
        // The browser sets Content-Length itself from the body; signing it makes S3 refuse a body of any other size.
        signedHeaders: { ...headers, "content-length": String(i.sizeBytes) },
      });
      return { url, method: "PUT", headers, expiresSeconds: expires };
    },

    async get(key, o) {
      const res = await send("GET", key);
      if (res.status === 404) return null;
      if (!res.ok) throw new S3Error("get", res.status);
      const max = o?.maxBytes;
      if (max !== undefined) {
        const len = Number(res.headers.get("content-length"));
        if (Number.isFinite(len) && len > max) {
          await res.body?.cancel();
          throw new S3ObjectTooLarge(max);
        }
        if (res.body) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let total = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > max) {
              await reader.cancel();
              throw new S3ObjectTooLarge(max);
            }
            chunks.push(value);
          }
          return Buffer.concat(chunks);
        }
      }
      return new Uint8Array(await res.arrayBuffer());
    },

    async head(key) {
      const res = await send("HEAD", key);
      if (res.status === 404) return null;
      if (!res.ok) throw new S3Error("head", res.status);
      const size = lengthOf(res);
      if (!Number.isFinite(size)) throw new S3Error("head", 502); // no usable Content-Length: treat as a bad gateway answer
      return { sizeBytes: size, contentType: typeOf(res) };
    },

    async peek(key, bytes) {
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 65_536) throw new Error("peek reads 1 to 65536 bytes");
      const res = await send("GET", key, { range: `bytes=0-${bytes - 1}` });
      if (res.status === 404) return null;
      // 416: the object is empty, so there are no first bytes.
      if (res.status === 416) {
        await res.body?.cancel();
        return new Uint8Array(0);
      }
      if (!res.ok) throw new S3Error("peek", res.status);
      // A server that ignores Range answers 200 with the whole object: read no more than asked for.
      if (!res.body) return new Uint8Array(0);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < bytes) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.length;
      }
      await reader.cancel().catch(() => undefined);
      return new Uint8Array(Buffer.concat(chunks).subarray(0, bytes));
    },

    async open(key, o) {
      const res = await send("GET", key);
      if (res.status === 404) return null;
      if (!res.ok) throw new S3Error("get", res.status);
      const size = lengthOf(res);
      const max = o?.maxBytes;
      if (max !== undefined && (!Number.isFinite(size) || size > max)) {
        await res.body?.cancel();
        throw new S3ObjectTooLarge(max);
      }
      if (!res.body) throw new S3Error("get", 502);
      return { body: res.body, sizeBytes: size, contentType: typeOf(res) };
    },

    async put(key, bytes, contentType) {
      if (bytes.length > MAX_PUT_BYTES) throw new Error("invalid upload size");
      const path = encPath(key);
      // A copy on its own ArrayBuffer: what fetch takes as a body, whatever buffer `bytes` views.
      const body = new Uint8Array(bytes);
      const headers = signRequest("PUT", host, path, opts.region, await creds(), now(), sha256(body), {
        "content-length": String(body.length),
        "content-type": checkType(contentType),
      });
      const res = await doFetch(`https://${host}${path}`, { method: "PUT", headers, body, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new S3Error("put", res.status);
      await res.body?.cancel();
    },

    async delete(key) {
      const res = await send("DELETE", key);
      if (res.status === 404 || res.status === 204 || res.ok) return;
      throw new S3Error("delete", res.status);
    },

    uri(key) {
      encPath(key); // refuses dot segments, as every other call does
      return `s3://${opts.bucket}/${key}`;
    },
  };
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Shared by the ECS and EC2 sources: caches until 60 s before expiry, concurrent callers share one refresh, failures are not cached. */
function refreshingCredentials(load: () => Promise<Record<string, unknown> | null>, label: string, now: () => Date): () => Promise<S3Credentials> {
  let cached: { creds: S3Credentials; expires: number } | null = null;
  let inflight: Promise<S3Credentials> | null = null;
  async function refresh(): Promise<S3Credentials> {
    const j = await load();
    const exp = j?.Expiration === undefined ? undefined : Date.parse(String(j.Expiration));
    if (!j || !isStr(j.AccessKeyId) || !isStr(j.SecretAccessKey) || (j.Token !== undefined && !isStr(j.Token)) || (exp !== undefined && !Number.isFinite(exp))) {
      throw new Error(`${label} credentials response is malformed`); // the body is not echoed
    }
    const creds: S3Credentials = { accessKeyId: j.AccessKeyId, secretAccessKey: j.SecretAccessKey, sessionToken: j.Token as string | undefined };
    cached = { creds, expires: exp ?? now().getTime() + 60_000 };
    return creds;
  }
  return async () => {
    if (cached && cached.expires - now().getTime() > 60_000) return cached.creds;
    inflight ??= refresh().finally(() => {
      inflight = null;
    });
    return inflight;
  };
}

/** Credentials from the ECS task role endpoint (AWS_CONTAINER_CREDENTIALS_RELATIVE_URI). Refreshes before expiry. */
export function ecsTaskRoleCredentials(
  relativeUri: string,
  fetchFn: FetchLike = (u, i) => fetch(u, i),
  now: () => Date = systemNow,
  timeoutMs = 5_000,
): () => Promise<S3Credentials> {
  return refreshingCredentials(
    async () => {
      const res = await fetchFn(`http://169.254.170.2${relativeUri}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new S3Error("credentials", res.status);
      return (await res.json()) as Record<string, unknown> | null;
    },
    "ECS",
    now,
  );
}

/** Credentials from the EC2 instance role through IMDSv2 (token, role name, then credentials). Refreshes before expiry. */
export function ec2InstanceRoleCredentials(
  fetchFn: FetchLike = (u, i) => fetch(u, i),
  now: () => Date = systemNow,
  timeoutMs = 5_000,
): () => Promise<S3Credentials> {
  const base = "http://169.254.169.254/latest";
  return refreshingCredentials(
    async () => {
      const tokenRes = await fetchFn(`${base}/api/token`, { method: "PUT", headers: { "x-aws-ec2-metadata-token-ttl-seconds": "300" }, signal: AbortSignal.timeout(timeoutMs) });
      if (!tokenRes.ok) throw new S3Error("credentials", tokenRes.status);
      const headers = { "x-aws-ec2-metadata-token": (await tokenRes.text()).trim() };
      const roleRes = await fetchFn(`${base}/meta-data/iam/security-credentials/`, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!roleRes.ok) throw new S3Error("credentials", roleRes.status);
      const role = (await roleRes.text()).split("\n")[0]?.trim() ?? "";
      if (!/^[\w+=,.@-]{1,128}$/.test(role)) throw new Error("EC2 role name is malformed");
      const res = await fetchFn(`${base}/meta-data/iam/security-credentials/${role}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new S3Error("credentials", res.status);
      return (await res.json()) as Record<string, unknown> | null;
    },
    "EC2",
    now,
  );
}
