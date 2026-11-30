// Request guard behind middleware.ts (AC-R30.1, AC-R30.3, AC-R30.4, AC-R30.5): pure, so it is tested without Next.js.
// Combines securityHeaders (every response) with the per-IP and per-receipt limiters (public routes only).
import { securityHeaders } from "./headers.ts";
import { checkPublicRoute, createRateLimiter, type RateLimiter } from "./rate-limit.ts";

/** Public route prefixes: Visitor_Form, Receipt_Page, withdrawal. The second path segment is the public token. */
export const PUBLIC_PREFIXES = ["/v/", "/r/", "/w/"] as const;

export interface GuardRequest {
  path: string;
  /** Value of the X-Forwarded-For header, if any. */
  forwardedFor?: string | null;
  /** Fallback address, for example the runtime's socket address. */
  remoteIp?: string | null;
}

export interface GuardDecision {
  allowed: boolean;
  /** 429 when refused, otherwise 200 (the caller passes the request on). */
  status: 200 | 429;
  headers: Record<string, string>;
  retryAfterSeconds: number;
}

export interface GuardOptions {
  now: () => number;
  /** Requests per window per IP and per receipt. */
  ipLimit?: number;
  receiptLimit?: number;
  windowMs?: number;
  scriptHashes?: string[];
}

/** The proxy appends the address it saw to X-Forwarded-For, so the last entry is the one a client cannot forge. */
export function clientIp(req: Pick<GuardRequest, "forwardedFor" | "remoteIp">): string {
  const parts = (req.forwardedFor ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : req.remoteIp?.trim() || "unknown";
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
  return (req) => {
    const headers = securityHeaders({ path: req.path, scriptHashes: opts.scriptHashes });
    const token = publicRouteToken(req.path);
    if (token === null) return { allowed: true, status: 200, headers, retryAfterSeconds: 0 };
    const r = checkPublicRoute(ipLimiter, receiptLimiter, clientIp(req), token || undefined);
    if (r.allowed) return { allowed: true, status: 200, headers, retryAfterSeconds: 0 };
    return { allowed: false, status: 429, headers: { ...headers, "Retry-After": String(r.retryAfterSeconds) }, retryAfterSeconds: r.retryAfterSeconds };
  };
}
