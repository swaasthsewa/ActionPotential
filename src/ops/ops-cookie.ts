// The operator session cookie `ap_ops` (CR1-R53.2). No node: imports, so middleware.ts can use it in the edge runtime.
//
// CR1-R53.2 scopes the cookie to /ops and /api/ops. A cookie has one Path, so the same token is set twice, once with
// Path=/ops and once with Path=/api/ops. RFC 6265 path matching sends a Path=/ops cookie to /ops and /ops/... but not to
// /opsx or any workspace page, so the browser never sends `ap_ops` outside the zone. Sign-out clears both. A Path=/ cookie
// that middleware ignores outside the zone was not chosen: the token would still travel with every workspace request.
// The time limits live here, not in session-rules.ts, because that module needs node:crypto and this one must not.

/** A session unused for 30 minutes is closed (CR1-R53.2). */
export const OPS_IDLE_MS = 30 * 60_000;
/** A session is closed 8 hours after sign-in however active it is (CR1-R53.2). */
export const OPS_HARD_LIMIT_MS = 8 * 60 * 60_000;

export const OPS_COOKIE = "ap_ops";
export const OPS_COOKIE_PATHS = ["/ops", "/api/ops"] as const;

const ATTRIBUTES = "HttpOnly; Secure; SameSite=Strict";

/** The two Set-Cookie values for a new operator session. Max-Age is the 8-hour hard limit; the server enforces both limits. */
export function opsSessionCookies(token: string): string[] {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new TypeError("opsSessionCookies: not an operator session token");
  const maxAge = Math.floor(OPS_HARD_LIMIT_MS / 1000);
  return OPS_COOKIE_PATHS.map((path) => `${OPS_COOKIE}=${token}; Path=${path}; ${ATTRIBUTES}; Max-Age=${maxAge}`);
}

/** The two Set-Cookie values that remove the operator session cookies. */
export function clearOpsSessionCookies(): string[] {
  return OPS_COOKIE_PATHS.map((path) => `${OPS_COOKIE}=; Path=${path}; ${ATTRIBUTES}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`);
}

/** True for /ops, /ops/..., /api/ops and /api/ops/...: the paths where `ap_ops` is read and workspace sessions are not. */
export function isOpsPath(pathname: string): boolean {
  return OPS_COOKIE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Reads the operator token from a Cookie header; null when absent or not shaped like a token (43 base64url characters). */
export function opsTokenFromCookieHeader(header: string | null | undefined): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== OPS_COOKIE) continue;
    const value = part.slice(i + 1).trim();
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  }
  return null;
}
