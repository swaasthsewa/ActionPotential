// S3 StoragePort adapter without the AWS SDK. AC-R28.1a, AC-R29.1, AC-R29.5a.
// SigV4 is done with node:crypto. Not run against real S3 (no network here); the presign path is checked against the
// AWS documented example in tests/unit/s3-storage.test.ts.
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

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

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

/** Header-signed request (Authorization header) for server-side GET and DELETE with an empty body. */
function signRequest(method: string, host: string, path: string, region: string, c: S3Credentials, now: Date): Record<string, string> {
  const stamp = amzDate(now);
  const date = stamp.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const headers: Record<string, string> = { host, "x-amz-content-sha256": EMPTY_SHA256, "x-amz-date": stamp };
  if (c.sessionToken) headers["x-amz-security-token"] = c.sessionToken;
  const names = Object.keys(headers).sort();
  const canonical = [method, path, "", names.map((n) => `${n}:${headers[n]}\n`).join(""), names.join(";"), EMPTY_SHA256].join("\n");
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

export interface S3Storage extends StoragePort {
  readonly kind: "s3";
  /** Like get, but refuses (S3ObjectTooLarge) once the object is known to exceed maxBytes, before reading it all. */
  get(key: string, opts?: { maxBytes?: number }): Promise<Uint8Array | null>;
}

export function createS3Storage(opts: S3Options): S3Storage {
  const host = opts.host ?? `${opts.bucket}.s3.${opts.region}.amazonaws.com`;
  const doFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const now = opts.now ?? systemNow;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const creds = async (): Promise<S3Credentials> => (typeof opts.credentials === "function" ? opts.credentials() : opts.credentials);

  async function send(method: "GET" | "DELETE", key: string): Promise<Response> {
    const path = encPath(key);
    const headers = signRequest(method, host, path, opts.region, await creds(), now());
    return doFetch(`https://${host}${path}`, { method, headers, signal: AbortSignal.timeout(timeoutMs) });
  }

  return {
    kind: "s3",

    async presignPut(key, contentType, expiresSeconds) {
      const expires = Math.max(1, Math.min(Math.floor(expiresSeconds), MAX_PRESIGN_SECONDS));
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

    async delete(key) {
      const res = await send("DELETE", key);
      if (res.status === 404 || res.status === 204 || res.ok) return;
      throw new S3Error("delete", res.status);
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
