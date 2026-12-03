// The answers of a request the per-workspace API limiter refused (CR1-R56.3; CR2-R8.1, CR2-R8.4). Pure: no I/O, so it runs
// under node:test (src/api-limit.ts, which counts the request, loads the Web wiring and cannot be).
//   - A JSON route answers apiLimitResponse: 429, the words and Retry-After (W1-A1).
//   - A form route follows `redirect`: back to the page the form was on, with the fixed ?error= code, never to / (W1-A4).
import { limitErrorCode } from "../../views/limit-notices.ts";

export interface ApiLimitRefusal {
  status: 429;
  /** Why, when it resets and what to do (refusalText). */
  text: string;
  retryAfterSeconds: number;
  /** Where a form route sends the browser: the page the post came from, with the fixed code (limitedFormRedirect). */
  redirect: string;
}

/** The fixed ?error= code of a refused request; the page's LimitRefusalNotice turns it into words. */
export const API_LIMIT_ERROR = limitErrorCode("api_calls_minute");

/** Where the refused request came from: the middleware's x-ap-path, and the browser's Referer and Host headers. */
export interface RefusedRequest {
  /** x-ap-path: the request's own path, set by middleware.ts for every request (a client's own header is replaced). */
  path: string;
  referer: string | null;
  host: string | null;
}

// A page's one-shot codes: a stale "saved" or "done" next to the refusal would say the refused action happened.
const DROPPED_PARAMS = ["error", "done", "saved", "notice"] as const;

/** A path the Location header may carry: one leading slash (never "//host" or "/\host", which a browser reads as another site). */
const safePath = (p: string): boolean => p.startsWith("/") && !p.startsWith("//") && !p.includes("\\");

function withCode(pathname: string, search: URLSearchParams): string {
  for (const k of DROPPED_PARAMS) search.delete(k);
  search.set("error", API_LIMIT_ERROR);
  return `${pathname}?${search.toString()}`;
}

/**
 * Where a refused form post is sent (CR2-R8.4). A form posts to an /api route, so the request's own path (x-ap-path) is the
 * route, not the page; the page is the Referer, which a browser sends on a same-origin post (Referrer-Policy is
 * strict-origin-when-cross-origin, src/platform/security/headers.ts). So:
 *   1. the Referer's path and query, when its host is this request's Host and it is a page (not /api/…);
 *   2. otherwise the request's own path (x-ap-path), when it is a page;
 *   3. otherwise Today ("/"), which shows every limit notice: a redirect to an /api route would answer a GET it does not
 *      take (found at the Wave 1 e2e gate, a post with no Referer).
 * Only a path is returned, so the redirect cannot leave the site.
 */
export function limitedFormRedirect(req: RefusedRequest): string {
  if (req.referer && req.host) {
    try {
      const from = new URL(req.referer);
      const page = from.pathname;
      if ((from.protocol === "https:" || from.protocol === "http:") && from.host === req.host && safePath(page) && page !== "/api" && !page.startsWith("/api/")) {
        return withCode(page, from.searchParams);
      }
    } catch {
      // Not a URL: fall through to the request's own path.
    }
  }
  // One leading slash whatever the header held, so even a malformed path stays on this site.
  const own = `/${req.path.replace(/^[/\\]+/, "")}`;
  return withCode(own === "/api" || own.startsWith("/api/") ? "/" : own, new URLSearchParams());
}

/** The JSON answer of a refused request, for the routes that answer JSON (the Expo sync, the palette, the key island). */
export function apiLimitResponse(l: ApiLimitRefusal): Response {
  return new Response(JSON.stringify({ ok: false, code: API_LIMIT_ERROR, message: l.text }), {
    status: l.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": String(l.retryAfterSeconds) },
  });
}
