// Security headers as a pure function (AC-R30.3, AC-R30.4, AC-R30.5). middleware.ts may call it.
export interface HeaderOptions {
  path: string;
  /** base64 SHA-256 hashes of allowed inline scripts, without the "sha256-" prefix */
  scriptHashes?: string[];
}

export function securityHeaders(opts: HeaderOptions): Record<string, string> {
  const scriptSrc = ["'self'", ...(opts.scriptHashes ?? []).map((h) => `'sha256-${h}'`)].join(" ");
  const capture = opts.path === "/capture" || opts.path.startsWith("/capture/");
  return {
    "Content-Security-Policy": [
      "default-src 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": capture ? "camera=(self), microphone=(self), geolocation=()" : "camera=(), microphone=(), geolocation=()",
  };
}
