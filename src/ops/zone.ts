// Zone separation in middleware.ts (CR1-R53.4, CR1-R53.7; design "Operator console"). Pure and edge-safe (no node:
// imports), so the middleware can use it and node:test can check it.
//
// /ops, /ops/..., /api/ops and /api/ops/... are the operator zone; every other path is the workspace zone.
//   * In the operator zone the workspace session cookie is removed from the request before any page or route sees it, so a
//     workspace member is signed out there and gets the operator sign-in. Pages other than the sign-in page need an
//     `ap_ops` cookie (the page still checks the session in Postgres, src/ops/guard.ts).
//   * In the workspace zone the `ap_ops` cookie is removed, so it is never read there. The browser does not send it outside
//     the zone anyway (its Path is /ops or /api/ops, src/ops/ops-cookie.ts), and an operator without a workspace session is
//     sent to the workspace sign-in by the edge guard like anyone else.
//   * With the console off (opsEnabled false), every zone path answers 404. With OPS_ALLOWED_CIDRS set, an address off the
//     list gets a plain refusal on every zone path, the sign-in page included.
import { addressAllowed, type CidrRule } from "./cidr.ts";
import { isOpsPath, OPS_COOKIE } from "./ops-cookie.ts";
import { SESSION_COOKIE } from "../platform/auth/cookie.ts";

export const OPS_SIGNIN_PATH = "/ops/signin";
export const OPS_HOME_PATH = "/ops";

/** Zone paths that need no operator session: the sign-in page, its POST route and sign-out (which clears the cookies). */
export const OPS_OPEN_PATHS: readonly string[] = [OPS_SIGNIN_PATH, "/api/ops/signin", "/api/ops/signout"];

/** The request header middleware sets on operator zone requests, so app/layout.tsx leaves out the workspace chrome. */
export const OPS_ZONE_HEADER = "x-ap-zone";

/**
 * Added to every operator zone response (CR1-R53.4). The Content-Security-Policy, with frame-ancestors 'none', comes from
 * securityHeaders like everywhere else. /ops is not listed in a robots.txt: a Disallow line would name the console to anyone
 * who reads the file, and would stop crawlers from fetching the pages and seeing the noindex.
 */
export const OPS_ZONE_HEADERS: Readonly<Record<string, string>> = { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" };

/** The body of the plain refusal for an address off OPS_ALLOWED_CIDRS (middleware and the route handlers). */
export const OPS_ADDRESS_REFUSAL = "This network address may not open the operator console. Connect from an allowed network, then try again.";

export interface ZoneRequest {
  path: string;
  cookie: string | null;
  /** clientIp() of the request; null when it has no usable address. */
  ip: string | null;
  /** opsEnabled() of the operator keys. */
  enabled: boolean;
  cidrs: readonly CidrRule[];
}

export type ZoneDecision =
  /** Not a zone path: pass on, with this Cookie header (the `ap_ops` cookie removed). */
  | { zone: "workspace"; cookie: string | null }
  /** The console is off: answer 404. */
  | { zone: "ops"; action: "not_found" }
  /** The address is not on OPS_ALLOWED_CIDRS: answer 403 with OPS_ADDRESS_REFUSAL. */
  | { zone: "ops"; action: "refuse_address" }
  /** No operator cookie on a path that needs one: 303 to the operator sign-in. */
  | { zone: "ops"; action: "sign_in" }
  /** Pass on, with this Cookie header (the workspace session cookie removed). */
  | { zone: "ops"; action: "pass"; cookie: string | null };

/** The Cookie header without the named cookie; null when nothing is left. */
export function withoutCookie(header: string | null, name: string): string | null {
  const kept = (header ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p !== "" && p.slice(0, p.includes("=") ? p.indexOf("=") : p.length).trim() !== name);
  return kept.length > 0 ? kept.join("; ") : null;
}

/** True when the Cookie header holds a cookie of this name, whatever its value. */
function hasCookie(header: string | null, name: string): boolean {
  return (header ?? "").split(";").some((p) => {
    const i = p.indexOf("=");
    return i > 0 && p.slice(0, i).trim() === name && p.slice(i + 1).trim() !== "";
  });
}

export function zoneDecision(req: ZoneRequest): ZoneDecision {
  if (!isOpsPath(req.path)) return { zone: "workspace", cookie: withoutCookie(req.cookie, OPS_COOKIE) };
  if (!req.enabled) return { zone: "ops", action: "not_found" };
  if (!addressAllowed(req.ip, req.cidrs)) return { zone: "ops", action: "refuse_address" };
  const cookie = withoutCookie(req.cookie, SESSION_COOKIE);
  if (!OPS_OPEN_PATHS.includes(req.path) && !hasCookie(cookie, OPS_COOKIE)) return { zone: "ops", action: "sign_in" };
  return { zone: "ops", action: "pass", cookie };
}
