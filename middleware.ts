// Next.js middleware (task 7.5). UNVERIFIED: Next.js is not installed here; all logic is in
// src/platform/security/edge-guard.ts (unit tested). Limiter state is per process, which fits the single Web process (AC-R32.3).
// Each request gets a CSP nonce. It goes on the request (x-nonce for app/layout.tsx, and the CSP header, which Next.js reads to
// nonce its own inline scripts) and on the response (the CSP the browser enforces).
import { NextResponse, type NextRequest } from "next/server";
import { createEdgeGuard, devFallbackIp } from "./src/platform/security/edge-guard.ts";
import { newNonce } from "./src/platform/security/headers.ts";
import { nodeEnvFromEnv } from "./src/platform/config/index.ts";
import { systemNow } from "./src/platform/clock/index.ts";

const guard = createEdgeGuard({ now: () => systemNow().getTime() });

export function middleware(req: NextRequest): NextResponse {
  const nonce = newNonce();
  const d = guard({
    path: req.nextUrl.pathname,
    forwardedFor: req.headers.get("x-forwarded-for"),
    // Next.js 15 removed req.ip; read it when a runtime still provides it, else the development fallback.
    remoteIp: (req as unknown as { ip?: string }).ip ?? devFallbackIp(nodeEnvFromEnv()),
    nonce,
    cookie: req.headers.get("cookie"),
  });
  let res: NextResponse;
  if (d.allowed) {
    const forward = new Headers(req.headers);
    forward.set("x-nonce", nonce);
    // The layout reads the path to decide whether to show the signed-in navigation.
    forward.set("x-ap-path", req.nextUrl.pathname);
    forward.set("Content-Security-Policy", d.headers["Content-Security-Policy"]);
    res = NextResponse.next({ request: { headers: forward } });
  } else if (d.status === 303) {
    res = NextResponse.redirect(new URL(d.location ?? "/signin", req.url), 303);
  } else if (d.status === 400) {
    res = new NextResponse("This request has no client address and was not served.", { status: 400 });
  } else {
    res = new NextResponse("Too many requests. Try again in " + d.retryAfterSeconds + " seconds.", { status: d.status });
  }
  for (const [k, v] of Object.entries(d.headers)) res.headers.set(k, v);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|txt|woff2?)$).*)"] };
