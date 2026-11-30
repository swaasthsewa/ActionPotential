// Session cookie name and header parser. No node: imports, so middleware.ts can use it in the edge runtime.
export const SESSION_COOKIE = "ap_session";

/** Reads the session token from a Cookie header; null when absent or not shaped like a token. */
export function tokenFromCookieHeader(header: string | null | undefined): string | null {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(i + 1).trim();
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  }
  return null;
}
