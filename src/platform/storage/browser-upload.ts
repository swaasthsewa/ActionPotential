// The browser side of a direct upload (CR-02 W3-L3, CR2-R37.1): ask the App for a ticket, PUT the file straight to the bucket
// with the signed headers, and hand the key back to the form. Pure over an injected fetch, with no node: imports, so client
// components import it and node:test runs it. The server side is ./direct-upload.ts.

/** The ticket a ticket route answers with (`{ ok: true, ticket }` in JSON). */
export interface BrowserTicket {
  key: string;
  url: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresSeconds: number;
  sizeBytes: number;
}

/**
 * Why a direct upload did not finish. `refused`: the App or the bucket said no (`code` carries the route's fixed code when it
 * gave one, for example too_large or type); `signed_out`: the session ended; `offline`: the network failed, so try later.
 */
export type BrowserUploadFailure = { ok: false; reason: "refused"; code: string; message?: string } | { ok: false; reason: "signed_out" | "offline" };
export type BrowserUploadResult = { ok: true; key: string } | BrowserUploadFailure;

type FetchLike = (url: string, init: { method: string; headers?: Record<string, string>; body?: string | Blob; credentials?: "same-origin" | "omit"; redirect?: "manual" | "error"; mode?: "cors" | "same-origin" }) => Promise<Pick<Response, "ok" | "status" | "type" | "json">>;

/** Fixed codes a ticket route may answer with; anything else reads as "refused". */
const CODE = /^[a-z_]{1,40}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The ticket in a route's JSON answer, or null when the answer is not one (the browser never PUTs to an address it cannot check). */
export function readTicket(body: unknown): BrowserTicket | null {
  if (!isRecord(body) || body.ok !== true || !isRecord(body.ticket)) return null;
  const t = body.ticket;
  if (typeof t.key !== "string" || typeof t.url !== "string" || t.method !== "PUT" || !isRecord(t.headers)) return null;
  if (typeof t.expiresSeconds !== "number" || typeof t.sizeBytes !== "number") return null;
  let url: URL;
  try {
    url = new URL(t.url);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(t.headers)) {
    if (typeof v !== "string") return null;
    headers[k] = v;
  }
  return { key: t.key, url: t.url, method: "PUT", headers, expiresSeconds: t.expiresSeconds, sizeBytes: t.sizeBytes };
}

/** The `type` a browser gives a File it cannot name (an .mbox, often) is ""; the ticket then asks for application/octet-stream. */
export const typeForUpload = (file: Pick<Blob, "type">): string => (file.type.trim() === "" ? "application/octet-stream" : file.type.split(";")[0]!.trim().toLowerCase());

/**
 * Asks `ticketUrl` (an App route, same origin) for a ticket for `file`, PUTs the file to the bucket and answers its key. The
 * caller then posts the key with the rest of its form instead of the file. `fields` are extra JSON fields the route reads (for
 * example `kind`).
 */
export async function uploadDirect(ticketUrl: string, file: Blob, fetchImpl: FetchLike, fields: Record<string, string> = {}): Promise<BrowserUploadResult> {
  const contentType = typeForUpload(file);
  let answer: Awaited<ReturnType<FetchLike>>;
  try {
    answer = await fetchImpl(ticketUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ ...fields, contentType, sizeBytes: file.size }),
      credentials: "same-origin",
      // A missing session is answered with a redirect to /signin; kept manual so it reads as signed out.
      redirect: "manual",
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (answer.type === "opaqueredirect" || answer.status === 401 || (answer.status >= 300 && answer.status < 400)) return { ok: false, reason: "signed_out" };
  const body: unknown = await answer.json().catch(() => null);
  const ticket = answer.ok ? readTicket(body) : null;
  if (!ticket) {
    const code = isRecord(body) && typeof body.code === "string" && CODE.test(body.code) ? body.code : "refused";
    // The route's own fixed words for its code, passed on as text for the page to show (never as markup).
    const message = code !== "refused" && isRecord(body) && typeof body.message === "string" && body.message.length <= 400 ? body.message : undefined;
    if (answer.status >= 500 && code === "refused") return { ok: false, reason: "offline" };
    return message === undefined ? { ok: false, reason: "refused", code } : { ok: false, reason: "refused", code, message };
  }
  if (ticket.sizeBytes !== file.size) return { ok: false, reason: "refused", code: "size_mismatch" };
  let put: Awaited<ReturnType<FetchLike>>;
  try {
    // No cookies go to the bucket; the signed headers go exactly as given (the browser adds Content-Length from the body).
    put = await fetchImpl(ticket.url, { method: "PUT", headers: ticket.headers, body: file, credentials: "omit", redirect: "error", mode: "cors" });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (put.ok) return { ok: true, key: ticket.key };
  // 5xx is the bucket being busy: try again later with a new ticket. Any other answer (403 for a bad or expired signature,
  // 412 for an object that exists) is a refusal the page reports.
  if (put.status >= 500) return { ok: false, reason: "offline" };
  return { ok: false, reason: "refused", code: put.status === 412 ? "exists" : "upload_refused" };
}

/** What a page's uploader answers: the key to send, `key: null` to send the file itself (no S3 on this site), or a failure. */
export type UploaderResult = { ok: true; key: string | null } | BrowserUploadFailure;

/**
 * An uploader for one page: tries a direct upload through `ticketUrl`, and once the route answers `not_direct` (no S3 on this
 * site: local development, tests, e2e) it stops asking and tells the page to post the file as before. So one page script works
 * with and without S3.
 */
export function createUploader(ticketUrl: string, fetchImpl: FetchLike): { upload(file: Blob, fields?: Record<string, string>): Promise<UploaderResult> } {
  let direct = true;
  return {
    async upload(file, fields = {}) {
      if (!direct) return { ok: true, key: null };
      const r = await uploadDirect(ticketUrl, file, fetchImpl, fields);
      if (!r.ok && r.reason === "refused" && r.code === "not_direct") {
        direct = false;
        return { ok: true, key: null };
      }
      return r;
    },
  };
}
