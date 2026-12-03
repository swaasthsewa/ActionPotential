// Delivery of the morning brief to the owner's webhook (CR-02 W2-D4; CR2-R21.4, CR2-P12, CR2-P1). This is the only module in
// the App that posts to an address a user gave (tests/unit/outbound-calls.test.ts keeps it so).
// Each attempt resolves the host once (node:dns lookup, all: true), refuses it unless every address is public (ssrf.ts), and
// connects to the vetted address itself: node:https is given the IP as the host, with the name only as the TLS server name
// and the Host header, so the certificate is still checked against the name and no second lookup happens. A redirect is not
// followed (node:https never follows one; a 3xx counts as a refusal). Each attempt has a 5 second deadline; at most 3 attempts,
// 1 and then 3 seconds apart, and only after a timeout, a network error, a 429 or a 5xx. Every failure is logged with the
// host, the attempt and a short outcome code: never the URL's path or query, which hold the webhook's secret.
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { vetWebhookUrl, type Lookup, type UrlRefusal } from "./ssrf.ts";

export const WEBHOOK_TIMEOUT_MS = 5_000;
export const WEBHOOK_ATTEMPTS = 3;
/** Wait before attempt 2 and attempt 3. */
export const WEBHOOK_BACKOFF_MS: readonly number[] = [1_000, 3_000];
/** Most response bytes read before the connection is closed. */
const RESPONSE_LIMIT = 16_384;

/** What one connection is asked to do. `address` is the vetted IP; `host` is the name for TLS and the Host header. */
export interface PostTarget {
  address: string;
  family: 4 | 6;
  host: string;
  /** True when the URL's host is itself an IP address (no TLS server name is sent then). */
  literal: boolean;
  /** Path and query, sent as the request target. Never logged. */
  path: string;
  body: string;
  timeoutMs: number;
}

/** One HTTPS POST; resolves with the status code, rejects with an Error carrying a `code` on a network failure or timeout. */
export type PostFn = (t: PostTarget) => Promise<{ status: number }>;

export type DeliveryOutcome =
  | "delivered"
  | "timeout"
  | "network"
  | "redirect_refused"
  | `status_${number}`
  | UrlRefusal;

export interface DeliveryLogEntry {
  host: string;
  attempt: number;
  outcome: DeliveryOutcome;
  /** A Node error code (ECONNREFUSED) or the refused address class (loopback); never a URL. */
  code?: string;
}

export type DeliveryResult = { ok: true; attempts: number } | { ok: false; attempts: number; outcome: DeliveryOutcome };

export interface DeliveryDeps {
  lookup?: Lookup;
  post?: PostFn;
  sleep?: (ms: number) => Promise<void>;
  /** Called for every failed attempt, and once for the delivery. Only host, attempt and outcome. */
  onAttempt?: (e: DeliveryLogEntry) => void;
}

/** node:dns lookup of every address, in the resolver's order. */
export const systemLookup: Lookup = async (host) => dnsLookup(host, { all: true, verbatim: true });

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class PostError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`webhook post failed: ${code}`);
    this.name = "PostError";
    this.code = code;
  }
}

/** The HTTPS POST to the vetted address. No agent (no pooled socket), no redirect handling, a hard deadline. */
export const httpsPost: PostFn = (t) =>
  new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      fn();
    };
    const req = httpsRequest({
      host: t.address,
      family: t.family,
      port: 443,
      method: "POST",
      path: t.path,
      agent: false,
      ...(t.literal ? {} : { servername: t.host }),
      // A lookup here would be a second resolution: the host is already an IP address, so refuse one if Node asks.
      lookup: (_h, _o, cb) => cb(new PostError("ELOOKUP_REFUSED"), ""),
      headers: {
        Host: t.host.includes(":") ? `[${t.host.replace(/^\[|\]$/g, "")}]` : t.host,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(Buffer.byteLength(t.body, "utf8")),
        "User-Agent": "ActionPotential-MorningBrief/1",
        Accept: "*/*",
      },
      timeout: t.timeoutMs,
    });
    const deadline = setTimeout(() => {
      req.destroy(new PostError("ETIMEDOUT"));
    }, t.timeoutMs);
    req.on("timeout", () => req.destroy(new PostError("ETIMEDOUT")));
    req.on("error", (e: Error & { code?: string }) => finish(() => reject(new PostError(typeof e.code === "string" ? e.code : "ENETWORK"))));
    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      let read = 0;
      res.on("data", (chunk: Buffer) => {
        read += chunk.length;
        if (read > RESPONSE_LIMIT) res.destroy();
      });
      res.on("end", () => finish(() => resolve({ status })));
      res.on("close", () => finish(() => resolve({ status })));
      res.on("error", () => finish(() => resolve({ status })));
    });
    req.end(t.body);
  });

const retryable = (outcome: DeliveryOutcome): boolean =>
  outcome === "timeout" || outcome === "network" || outcome === "unresolved" || outcome === "status_429" || /^status_5\d\d$/.test(outcome);

/**
 * Posts `body` (JSON text) to the webhook. Each attempt vets the address again before it connects. Returns how it ended; never
 * throws, and never puts the URL in what it reports.
 */
export async function deliverWebhook(url: string, body: string, deps: DeliveryDeps = {}): Promise<DeliveryResult> {
  const lookup = deps.lookup ?? systemLookup;
  const post = deps.post ?? httpsPost;
  const sleep = deps.sleep ?? realSleep;
  let host = "unknown";
  try {
    host = new URL(url).hostname || "unknown";
  } catch {
    // An unreadable URL is refused by the vetting below; the host stays "unknown" in the log.
  }
  let last: DeliveryOutcome = "network";
  for (let attempt = 1; attempt <= WEBHOOK_ATTEMPTS; attempt++) {
    if (attempt > 1) await sleep(WEBHOOK_BACKOFF_MS[attempt - 2] ?? 3_000);
    const vetted = await vetWebhookUrl(url, lookup);
    if (!vetted.ok) {
      last = vetted.reason;
      deps.onAttempt?.({ host, attempt, outcome: last, ...(vetted.detail ? { code: vetted.detail } : {}) });
      if (!retryable(last)) return { ok: false, attempts: attempt, outcome: last };
      continue;
    }
    const target: PostTarget = {
      address: vetted.address,
      family: vetted.family,
      host: vetted.host,
      literal: vetted.literal,
      path: `${vetted.url.pathname}${vetted.url.search}`,
      body,
      timeoutMs: WEBHOOK_TIMEOUT_MS,
    };
    try {
      const { status } = await post(target);
      if (status >= 200 && status < 300) return { ok: true, attempts: attempt };
      last = status >= 300 && status < 400 ? "redirect_refused" : `status_${status}`;
      deps.onAttempt?.({ host, attempt, outcome: last });
      if (!retryable(last)) return { ok: false, attempts: attempt, outcome: last };
    } catch (e) {
      const raw = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
      const code = typeof raw === "string" ? raw : "ENETWORK";
      last = code === "ETIMEDOUT" ? "timeout" : "network";
      deps.onAttempt?.({ host, attempt, outcome: last, code: /^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : "ENETWORK" });
    }
  }
  return { ok: false, attempts: WEBHOOK_ATTEMPTS, outcome: last };
}

export { PostError };
