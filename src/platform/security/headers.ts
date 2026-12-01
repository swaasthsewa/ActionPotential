// Security headers as a pure function (AC-R30.3, AC-R30.4, AC-R30.5). middleware.ts may call it.
export interface HeaderOptions {
  path: string;
  /** base64 SHA-256 hashes of allowed inline scripts, without the "sha256-" prefix */
  scriptHashes?: string[];
  /** Per-request nonce (base64) for inline scripts, including the ones Next.js writes; see newNonce. */
  nonce?: string;
}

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
      "connect-src 'self'",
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
