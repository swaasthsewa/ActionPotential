// Next.js proxy (task 7.5; the middleware file until Next.js 16 renamed it, CR-02 W3-Z3). It runs on the Node.js runtime,
// in the Web process. All logic is in src/platform/security/edge-guard.ts (unit tested). Limiter state is per process, which
// fits the single Web process (AC-R32.3).
// Each request gets a CSP nonce. It goes on the request (x-nonce for app/layout.tsx, and the CSP header, which Next.js reads to
// nonce its own inline scripts) and on the response (the CSP the browser enforces).
// The operator zone (/ops, /api/ops; CR1-R53.4, CR1-R53.7) is decided by src/ops/zone.ts: there the workspace session cookie
// is removed from the request, and everywhere else the `ap_ops` cookie is.
import { NextResponse, type NextRequest } from "next/server";
import { clientIp, createEdgeGuard, devFallbackIp } from "./src/platform/security/edge-guard.ts";
import { newNonce } from "./src/platform/security/headers.ts";
import { loadOpsConfig, nodeEnvFromEnv, opsEnabled, uploadOriginsFromEnv } from "./src/platform/config/index.ts";
import { systemNow } from "./src/platform/clock/index.ts";
import { parseCidrList, type CidrRule } from "./src/ops/cidr.ts";
import { OPS_ADDRESS_REFUSAL, OPS_SIGNIN_PATH, OPS_ZONE_HEADER, OPS_ZONE_HEADERS, zoneDecision } from "./src/ops/zone.ts";

// The upload pages may PUT straight to the S3 bucket (CR2-R37.1); every other page keeps connect-src 'self'.
const guard = createEdgeGuard({ now: () => systemNow().getTime(), uploadOrigins: uploadOriginsFromEnv() });

let opsZone: { enabled: boolean; cidrs: CidrRule[] } | undefined;
/** Read once per process. Invalid operator keys leave the console off here; the Node side reports the ConfigError. */
function opsZoneSettings(): { enabled: boolean; cidrs: CidrRule[] } {
  if (opsZone) return opsZone;
  try {
    const ops = loadOpsConfig();
    const cidrs = parseCidrList(ops.get("OPS_ALLOWED_CIDRS"));
    opsZone = { enabled: opsEnabled(ops) && cidrs !== null, cidrs: cidrs ?? [] };
  } catch {
    opsZone = { enabled: false, cidrs: [] };
  }
  return opsZone;
}

export function proxy(req: NextRequest): NextResponse {
  const nonce = newNonce();
  const path = req.nextUrl.pathname;
  const forwardedFor = req.headers.get("x-forwarded-for");
  // Next.js 15 removed req.ip; read it when a runtime still provides it, else the development fallback.
  const remoteIp = (req as unknown as { ip?: string }).ip ?? devFallbackIp(nodeEnvFromEnv());
  const d = guard({ path, forwardedFor, remoteIp, nonce, cookie: req.headers.get("cookie") });
  const ops = opsZoneSettings();
  const zone = zoneDecision({ path, cookie: req.headers.get("cookie"), ip: clientIp({ forwardedFor, remoteIp }), ...ops });
  const opsZoneOn = zone.zone === "ops" && zone.action !== "not_found";
  let res: NextResponse;
  if (d.allowed) {
    const forward = new Headers(req.headers);
    forward.set("x-nonce", nonce);
    // The layout reads the path to decide whether to show the signed-in navigation.
    forward.set("x-ap-path", path);
    forward.set("Content-Security-Policy", d.headers["Content-Security-Policy"]);
    // Only the proxy says a request is in the operator zone; a client's own header is dropped.
    forward.delete(OPS_ZONE_HEADER);
    if (zone.zone === "workspace" || zone.action === "pass") {
      if (zone.cookie === null) forward.delete("cookie");
      else forward.set("cookie", zone.cookie);
    }
    if (zone.zone === "workspace") {
      res = NextResponse.next({ request: { headers: forward } });
    } else if (zone.action === "pass") {
      forward.set(OPS_ZONE_HEADER, "ops");
      res = NextResponse.next({ request: { headers: forward } });
    } else if (zone.action === "not_found") {
      // The console is off: the path answers as an unknown one does (the not-found page, status 404).
      forward.set("x-ap-path", "/404");
      res = NextResponse.rewrite(new URL("/404", req.url), { request: { headers: forward } });
    } else if (zone.action === "refuse_address") {
      res = new NextResponse(OPS_ADDRESS_REFUSAL, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    } else {
      res = NextResponse.redirect(new URL(OPS_SIGNIN_PATH, req.url), 303);
    }
  } else if (d.status === 303) {
    res = NextResponse.redirect(new URL(d.location ?? "/signin", req.url), 303);
  } else if (d.status === 400) {
    res = new NextResponse("This request has no client address and was not served.", { status: 400 });
  } else {
    res = new NextResponse("Too many requests. Try again in " + d.retryAfterSeconds + " seconds.", { status: d.status });
  }
  for (const [k, v] of Object.entries(d.headers)) res.headers.set(k, v);
  if (opsZoneOn) for (const [k, v] of Object.entries(OPS_ZONE_HEADERS)) res.headers.set(k, v);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|txt|woff2?)$).*)"] };
