// Next.js middleware (task 7.5). UNVERIFIED: Next.js is not installed here; all logic is in
// src/platform/security/edge-guard.ts (unit tested). Limiter state is per process, which fits the single Web process (AC-R32.3).
import { NextResponse, type NextRequest } from "next/server";
import { createEdgeGuard } from "./src/platform/security/edge-guard.ts";
import { INIT_SCRIPT_HASH } from "./src/platform/theme/init-script.ts";
import { systemNow } from "./src/platform/clock/index.ts";

const guard = createEdgeGuard({ now: () => systemNow().getTime(), scriptHashes: [INIT_SCRIPT_HASH] });

export function middleware(req: NextRequest): NextResponse {
  const d = guard({ path: req.nextUrl.pathname, forwardedFor: req.headers.get("x-forwarded-for") });
  const res = d.allowed
    ? NextResponse.next()
    : new NextResponse("Too many requests. Try again in " + d.retryAfterSeconds + " seconds.", { status: d.status });
  for (const [k, v] of Object.entries(d.headers)) res.headers.set(k, v);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
