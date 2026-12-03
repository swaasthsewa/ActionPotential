// Request guard behind middleware.ts (AC-R30.1, AC-R30.3, AC-R30.4, AC-R30.5): pure, so it is tested without Next.js.
// Combines securityHeaders (every response) with the per-IP and per-receipt limiters (public routes only).
import { securityHeaders } from "./headers.ts";
import { tokenFromCookieHeader } from "../auth/cookie.ts";
import { isOpsPath } from "../../ops/ops-cookie.ts";
import { checkPublicRoute, createRateLimiter, ipKeyOf, type RateLimiter } from "./rate-limit.ts";

/**
 * Public route prefixes: Visitor_Form, Receipt_Page, withdrawal and invite acceptance. The segment after the prefix is the public token.
 * "/c/e/" and "/c/r/" are the pages (tasks 15.2, 15.3) and "/api/c/e/" and "/api/c/r/" their POST routes; the others are older names kept.
 * "/invite/" and "/api/invite/" are the invite accept page and its POST route (CR-01 task 52.2, original task 38): the person
 * opening the link is not a member yet, and each invite token gets its own small bucket, as a receipt token does.
 * "/c/g/" and "/api/c/g/" are the guardian page and its POST route (CR-01 task 44.1, AC-R38.3): a guardian is not a member, and
 * each guardian token gets its own small bucket too.
 */
export const PUBLIC_PREFIXES = ["/v/", "/r/", "/w/", "/c/e/", "/c/r/", "/c/g/", "/api/c/e/", "/api/c/r/", "/api/c/g/", "/invite/", "/api/invite/"] as const;

/**
 * Booth routes: the token is printed on a poster and shared by every visitor, so it cannot have its own small bucket (one script
 * would lock the form for everyone). These routes are limited per IP only.
 */
export const BOOTH_PREFIXES = ["/c/e/", "/api/c/e/"] as const;

export interface GuardRequest {
  path: string;
  /** Value of the X-Forwarded-For header, if any. */
  forwardedFor?: string | null;
  /** Fallback address, for example the runtime's socket address. */
  remoteIp?: string | null;
  /** Per-request nonce for the Content-Security-Policy (see newNonce). */
  nonce?: string;
  /** Value of the Cookie header, if any. Used for the sign-in redirect only; the page still checks the session in Postgres. */
  cookie?: string | null;
}

export interface GuardDecision {
  allowed: boolean;
  /** 429 when over a limit, 400 when a public route has no client address, 303 to `location` when sign-in is needed, otherwise 200 (the caller passes the request on). */
  status: 200 | 303 | 400 | 429;
  location?: string;
  headers: Record<string, string>;
  retryAfterSeconds: number;
}

export interface GuardOptions {
  now: () => number;
  /** Requests per window per IP and per receipt. */
  ipLimit?: number;
  receiptLimit?: number;
  /** Requests per window per IP for each open, token-less route that does work for anyone (OPEN_LIMITED_ROUTES by default). */
  openLimits?: Readonly<Record<string, number>>;
  windowMs?: number;
  scriptHashes?: string[];
  /** The upload bucket's https origin(s), for the upload pages' connect-src (securityHeaders, CR2-R37.1). Empty without S3. */
  uploadOrigins?: readonly string[];
}

/**
 * The proxy appends the address it saw to X-Forwarded-For, so the last entry is the one a client cannot forge (provisional: it
 * holds for exactly one proxy, the ALB; pending owner confirmation, see docs/decisions.md). Without the header the remote address
 * is used. With neither it returns null and callers refuse the request: one shared "unknown" bucket would let one client lock out all others.
 */
export function clientIp(req: Pick<GuardRequest, "forwardedFor" | "remoteIp">): string | null {
  const parts = (req.forwardedFor ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : req.remoteIp?.trim() || null;
}

/** Address to use when a request has none. Only `next dev` gets one (a local browser sends no X-Forwarded-For); production gets undefined and refuses such requests. */
export const devFallbackIp = (nodeEnv: string | undefined): string | undefined => (nodeEnv === "development" ? "127.0.0.1" : undefined);

// /demo is the public persona page; /sw.js and /manifest.webmanifest are the Expo Mode service worker and app manifest.
// /docs and /docs/* are the published Docs_Pages (task 10.4, AC-R32.9).
// /trust is the public trust page with the sample ledger, /verify redirects to /trust#verify, and /api/trust/verify checks a
// posted copy against the sample key only (CR1-R39.5, CR1-R40.2). None of them reads the database.
// /how-it-works, /features and /pricing are the public marketing pages (CR1-R52.1). The first two read fixed copy only, and
// /pricing reads only the published_plans and published_service_charges views (CR1-P5).
// /reset/request and /reset/<token> are the password reset pages (CR-02 W2-A6): the person is signed out; the link is the credential.
const OPEN_PAGES = ["/signin", "/signup", "/reset", "/api/health", "/demo", "/sw.js", "/manifest.webmanifest", "/docs", "/trust", "/api/trust/verify", "/how-it-works", "/features", "/pricing"];

/**
 * Open routes without a token that still do work for anyone, limited per IP in their own bucket (AC-R30.1). The public verifier
 * parses and checks up to 256 KB per request, so it gets 20 a minute. The Kiro Lab run (/api/lab/mcp-run) makes or reuses the
 * sandbox workspace and runs three MCP tool calls, so it gets 30 a minute (CR1-R56.9; LAB_MCP_RUN_PER_MINUTE in
 * src/views/lab-mcp.ts).
 */
export const OPEN_LIMITED_ROUTES: Readonly<Record<string, number>> = { "/api/trust/verify": 20, "/api/lab/mcp-run": 30 };

/**
 * /lab is the public Kiro Lab (CR1-R25.1, phase G): sample data only, like /trust. /api/lab/mcp-run is its privacy check,
 * which reads only the sandbox workspace built from the seed (CR1-R45.2).
 */
const SHOWCASE_OPEN_PAGES = ["/lab", "/api/lab/mcp-run"];

/**
 * True for every route that needs a session: all but `/`, the sign-in and sign-up pages, /api/auth/*, /api/health and the public
 * token routes. The middleware only checks that a well-formed cookie is present; each page checks the session in Postgres.
 */
export function needsSession(path: string): boolean {
  // CR1-R25.1: `/` is open, and the page decides by session (Today for a member, the showcase for anyone else). Exactly `/`.
  if (path === "/") return false;
  // CR1-R53.7: the operator zone ignores workspace sessions and checks its own `ap_ops` cookie (src/ops/zone.ts).
  if (isOpsPath(path)) return false;
  if ([...OPEN_PAGES, ...SHOWCASE_OPEN_PAGES].some((p) => path === p || path.startsWith(`${p}/`))) return false;
  return !path.startsWith("/api/auth/") && !PUBLIC_PREFIXES.some((p) => path.startsWith(p));
}

/** Returns the token segment of a public path, "" for a public path without one, or null for a route that is not public. */
export function publicRouteToken(path: string): string | null {
  const prefix = PUBLIC_PREFIXES.find((p) => path.startsWith(p));
  if (!prefix) return null;
  return path.slice(prefix.length).split("/")[0] ?? "";
}

export function createEdgeGuard(opts: GuardOptions): (req: GuardRequest) => GuardDecision {
  const windowMs = opts.windowMs ?? 60_000;
  const ipLimiter: RateLimiter = createRateLimiter(opts.ipLimit ?? 60, windowMs, opts.now);
  const receiptLimiter: RateLimiter = createRateLimiter(opts.receiptLimit ?? 20, windowMs, opts.now);
  const openLimiters = new Map<string, RateLimiter>(
    Object.entries(opts.openLimits ?? OPEN_LIMITED_ROUTES).map(([path, limit]) => [path, createRateLimiter(limit, windowMs, opts.now)]),
  );
  return (req) => {
    const headers = securityHeaders({ path: req.path, scriptHashes: opts.scriptHashes, nonce: req.nonce, uploadOrigins: opts.uploadOrigins });
    const token = publicRouteToken(req.path);
    const open = openLimiters.get(req.path);
    if (token === null && open) {
      const ip = clientIp(req);
      if (ip === null) return { allowed: false, status: 400, headers, retryAfterSeconds: 0 };
      const r = open.hit(`ip:${ipKeyOf(ip)}`);
      if (r.allowed) return { allowed: true, status: 200, headers, retryAfterSeconds: 0 };
      return { allowed: false, status: 429, headers: { ...headers, "Retry-After": String(r.retryAfterSeconds) }, retryAfterSeconds: r.retryAfterSeconds };
    }
    if (token === null) {
      if (needsSession(req.path) && tokenFromCookieHeader(req.cookie) === null) {
        return { allowed: false, status: 303, location: "/signin", headers, retryAfterSeconds: 0 };
      }
      return { allowed: true, status: 200, headers, retryAfterSeconds: 0 };
    }
    const ip = clientIp(req);
    if (ip === null) return { allowed: false, status: 400, headers, retryAfterSeconds: 0 };
    const r = checkPublicRoute(ipLimiter, receiptLimiter, ip, BOOTH_PREFIXES.some((p) => req.path.startsWith(p)) ? undefined : token || undefined);
    if (r.allowed) return { allowed: true, status: 200, headers, retryAfterSeconds: 0 };
    return { allowed: false, status: 429, headers: { ...headers, "Retry-After": String(r.retryAfterSeconds) }, retryAfterSeconds: r.retryAfterSeconds };
  };
}
