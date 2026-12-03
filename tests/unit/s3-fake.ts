// A fake S3 endpoint for the direct-upload tests (CR-02 W3-L3, CR2-R37.1). It is a fetch stub that checks every SigV4
// signature with its own, independent implementation (written from the AWS SigV4 documentation, not from src/), and answers
// as S3 does for what the adapter uses: presigned PUT (signed Content-Length, Content-Type and If-None-Match), header-signed
// GET (with Range), HEAD, PUT and DELETE. Synthetic only; no network.
import { createHash, createHmac } from "node:crypto";

export interface FakeObject {
  bytes: Uint8Array;
  contentType: string;
}

export interface FakeS3 {
  objects: Map<string, FakeObject>;
  calls: { method: string; path: string; status: number }[];
  fetch: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: Uint8Array | Blob | string; signal?: AbortSignal }) => Promise<Response>;
  /** Plays the browser's PUT of `body` to a presigned URL: the browser adds Host and Content-Length itself. */
  browserPut(url: string, headers: Record<string, string>, body: Uint8Array): Promise<Response>;
}

const sha = (b: string | Uint8Array): string => createHash("sha256").update(b).digest("hex");
const mac = (k: string | Buffer, d: string): Buffer => createHmac("sha256", k).update(d).digest();
// RFC 3986 unreserved characters stay; everything else is percent-encoded with upper-case hex.
const uri = (s: string): string => [...new TextEncoder().encode(s)].map((b) => (/[A-Za-z0-9\-._~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`)).join("");

function signature(secret: string, stamp: string, region: string, canonical: string): string {
  const date = stamp.slice(0, 8);
  const scope = `${date}/${region}/s3/aws4_request`;
  const key = mac(mac(mac(mac(`AWS4${secret}`, date), region), "s3"), "aws4_request");
  return createHmac("sha256", key).update(["AWS4-HMAC-SHA256", stamp, scope, sha(canonical)].join("\n")).digest("hex");
}

const xml = (status: number, code: string): Response => new Response(`<Error><Code>${code}</Code></Error>`, { status, headers: { "content-type": "application/xml" } });

export function fakeS3(o: { host: string; region: string; secrets: Record<string, string>; now: () => Date }): FakeS3 {
  const objects = new Map<string, FakeObject>();
  const calls: FakeS3["calls"] = [];

  /** Checks the signature; answers the error response, or null when it holds. */
  function verify(method: string, url: URL, headers: Record<string, string>, body: Uint8Array): Response | null {
    const q = url.searchParams;
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    lower.host = url.host;
    let accessKey: string;
    let stamp: string;
    let signed: string[];
    let given: string;
    let payload: string;
    if (q.has("X-Amz-Signature")) {
      const cred = (q.get("X-Amz-Credential") ?? "").split("/");
      accessKey = cred[0] ?? "";
      stamp = q.get("X-Amz-Date") ?? "";
      signed = (q.get("X-Amz-SignedHeaders") ?? "").split(";");
      given = q.get("X-Amz-Signature") ?? "";
      payload = "UNSIGNED-PAYLOAD";
      const issued = Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8), +stamp.slice(9, 11), +stamp.slice(11, 13), +stamp.slice(13, 15));
      if (o.now().getTime() > issued + Number(q.get("X-Amz-Expires")) * 1000) return xml(403, "AccessDenied");
    } else {
      const auth = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/[^,]+, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(lower.authorization ?? "");
      if (!auth) return xml(403, "AccessDenied");
      accessKey = auth[1]!;
      signed = auth[2]!.split(";");
      given = auth[3]!;
      stamp = lower["x-amz-date"] ?? "";
      payload = lower["x-amz-content-sha256"] ?? "";
      if (payload !== sha(body)) return xml(400, "XAmzContentSHA256Mismatch");
    }
    const secret = o.secrets[accessKey];
    if (!secret) return xml(403, "InvalidAccessKeyId");
    for (const h of signed) if (lower[h] === undefined) return xml(403, "SignatureDoesNotMatch");
    const query = [...q.entries()].filter(([k]) => k !== "X-Amz-Signature").map(([k, v]) => [uri(k), uri(v)] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
    const canonical = [method, url.pathname, query, signed.map((h) => `${h}:${lower[h]!.trim()}\n`).join(""), signed.join(";"), payload].join("\n");
    return signature(secret, stamp, o.region, canonical) === given ? null : xml(403, "SignatureDoesNotMatch");
  }

  async function handle(urlText: string, init: { method?: string; headers?: Record<string, string>; body?: Uint8Array | Blob | string } = {}): Promise<Response> {
    const url = new URL(urlText);
    const method = init.method ?? "GET";
    const headers = { ...(init.headers ?? {}) };
    const body = init.body === undefined ? new Uint8Array(0) : init.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : typeof init.body === "string" ? new TextEncoder().encode(init.body) : init.body;
    const answer = (r: Response): Response => {
      calls.push({ method, path: url.pathname, status: r.status });
      return r;
    };
    if (url.host !== o.host) return answer(xml(400, "WrongHost"));
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    // The client sends Content-Length for a body; S3 compares it with the signed value.
    if (method === "PUT" && lower["content-length"] !== undefined && Number(lower["content-length"]) !== body.length) return answer(xml(400, "IncompleteBody"));
    const bad = verify(method, url, headers, body);
    if (bad) return answer(bad);
    const key = decodeURIComponent(url.pathname.slice(1));
    const obj = objects.get(key);
    switch (method) {
      case "PUT":
        if (lower["if-none-match"] === "*" && obj) return answer(xml(412, "PreconditionFailed"));
        objects.set(key, { bytes: body, contentType: lower["content-type"] ?? "binary/octet-stream" });
        return answer(new Response(null, { status: 200 }));
      case "HEAD":
        if (!obj) return answer(new Response(null, { status: 404 }));
        return answer(new Response(null, { status: 200, headers: { "content-length": String(obj.bytes.length), "content-type": obj.contentType } }));
      case "GET": {
        if (!obj) return answer(xml(404, "NoSuchKey"));
        const range = /^bytes=(\d+)-(\d+)$/.exec(lower.range ?? "");
        if (range) {
          if (obj.bytes.length === 0) return answer(xml(416, "InvalidRange"));
          const part = obj.bytes.slice(Number(range[1]), Number(range[2]) + 1);
          return answer(new Response(new Uint8Array(part), { status: 206, headers: { "content-length": String(part.length), "content-type": obj.contentType } }));
        }
        return answer(new Response(new Uint8Array(obj.bytes), { status: 200, headers: { "content-length": String(obj.bytes.length), "content-type": obj.contentType } }));
      }
      case "DELETE":
        objects.delete(key);
        return answer(new Response(null, { status: 204 }));
      default:
        return answer(xml(405, "MethodNotAllowed"));
    }
  }

  return {
    objects,
    calls,
    fetch: (url, init) => handle(url, init),
    browserPut: (url, headers, body) => handle(url, { method: "PUT", headers: { ...headers, "content-length": String(body.length) }, body }),
  };
}
