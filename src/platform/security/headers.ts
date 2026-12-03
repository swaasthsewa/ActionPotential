// Security headers as a pure function (AC-R30.3, AC-R30.4, AC-R30.5; CR2-R37.1 for the upload pages' connect-src).
// middleware.ts may call it.
export interface HeaderOptions {
  path: string;
  /** base64 SHA-256 hashes of allowed inline scripts, without the "sha256-" prefix */
  scriptHashes?: string[];
  /** Per-request nonce (base64) for inline scripts, including the ones Next.js writes; see newNonce. */
  nonce?: string;
  /**
   * The https origins browsers PUT uploads to (the S3 bucket, src/platform/storage/raw-keys.ts uploadOrigin). Added to
   * connect-src on the upload pages only (isUploadPage), so every other page keeps connect-src 'self' (CR2-R37.1).
   */
  uploadOrigins?: readonly string[];
}

/**
 * Pages whose scripts PUT a file straight to the upload bucket: the import form, Expo Mode capture and the card batch upload
 * (CR2-R37.1). Only these get the bucket in connect-src.
 */
export function isUploadPage(path: string): boolean {
  return path === "/imports/new" || path === "/capture" || path.startsWith("/capture/") || /^\/events\/[^/]+\/cards(?:\/|$)/.test(path);
}

// An origin as CSP takes it: https, a host name, an optional port, nothing else (no path, quote, space or semicolon).
const ORIGIN_SHAPE = /^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;

/** 128 random bits, base64. Uses Web Crypto, which exists in the Node and edge runtimes. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

const NONCE_SHAPE = /^[A-Za-z0-9+/]{16,}={0,2}$/;

export function securityHeaders(opts: HeaderOptions): Record<string, string> {
  if (opts.nonce !== undefined && !NONCE_SHAPE.test(opts.nonce)) throw new Error("nonce must be base64 of at least 12 bytes");
  for (const o of opts.uploadOrigins ?? []) if (!ORIGIN_SHAPE.test(o)) throw new Error("upload origin must be https://<host> with no path");
  const connect = ["'self'", ...(isUploadPage(opts.path) ? (opts.uploadOrigins ?? []) : [])].join(" ");
  const scriptSrc = ["'self'", ...(opts.nonce ? [`'nonce-${opts.nonce}'`] : []), ...(opts.scriptHashes ?? []).map((h) => `'sha256-${h}'`)].join(" ");
  const capture = opts.path === "/capture" || opts.path.startsWith("/capture/");
  // The Approval desk's hand-over form answers with a redirect to the user's own WhatsApp (wa.me, which redirects on to
  // api.whatsapp.com) or mail app (mailto:). form-action also covers redirects, so 'self' alone blocked every hand-over.
  // Only that page gets the extra targets.
  const formAction = opts.path === "/approvals" ? "form-action 'self' https://wa.me https://api.whatsapp.com mailto:" : "form-action 'self'";
  return {
    "Content-Security-Policy": [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self'",
      "img-src 'self' data: blob:",
      `connect-src ${connect}`,
      "object-src 'none'",
      "base-uri 'self'",
      formAction,
      "frame-ancestors 'none'",
    ].join("; "),
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": capture ? "camera=(self), microphone=(self), geolocation=()" : "camera=(), microphone=(), geolocation=()",
  };
}
