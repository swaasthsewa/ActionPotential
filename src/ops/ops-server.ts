// Server wiring for the operator console (CR1-R53.1, CR1-R53.2, CR1-R53.7): the route handlers' dependencies, the page guard
// requireOperator() and its route variant operatorForRoute(). The decisions are in signin.ts and guard.ts (unit tested);
// this file only reads the request, the config and the Clock, and turns a decision into a Response or a redirect.
// One pair of sign-in limiters per Web process, like the workspace ones (AC-R32.3: one Web process).
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { loadConfig, nodeEnvFromEnv, opsEnabled, type Config } from "../platform/config/index.ts";
import { systemNow } from "../platform/clock/index.ts";
import { createLogger } from "../platform/log/index.ts";
import { clientIp, devFallbackIp } from "../platform/security/edge-guard.ts";
import { isSameOriginRequest } from "../platform/auth/handlers.ts";
import { parseCidrList } from "./cidr.ts";
import { secretBoxKey } from "./secret-box.ts";
import { createOpsSignInLimiters } from "./session-rules.ts";
import { opsAuthStore } from "./ops-db.ts";
import { handleOpsSignIn, handleOpsSignOut, type OpsResponse, type OpsSignInForm, type OpsZoneSettings } from "./signin.ts";
import { operatorGate, type OperatorSession } from "./guard.ts";

export type { OperatorSession } from "./guard.ts";

const limiters = createOpsSignInLimiters(() => systemNow().getTime());

const log = (message: string, fields: Record<string, string>): void => createLogger((line) => console.log(line)).log("warn", message, fields);

function zoneSettings(config: Config): OpsZoneSettings {
  const cidrs = parseCidrList(config.get("OPS_ALLOWED_CIDRS"));
  // loadConfig already refuses an invalid list; null here still closes the console rather than allowing every address.
  return { enabled: opsEnabled(config) && cidrs !== null, cidrs: cidrs ?? [] };
}

/** The client address as the middleware sees it: the last X-Forwarded-For entry; only `next dev` has a fallback. */
function ipOf(forwardedFor: string | null): string | null {
  return clientIp({ forwardedFor, remoteIp: devFallbackIp(nodeEnvFromEnv()) });
}

/** Refuses a form post from another site, as the workspace routes do. */
export function opsCrossSite(req: Request): boolean {
  return !isSameOriginRequest(req.headers);
}

export const CROSS_SITE_REFUSAL = "Requests from another site are refused.";

export function toOpsResponse(r: OpsResponse): Response {
  const h = new Headers({ "Cache-Control": "no-store" });
  if (r.status === 404) return new Response("Not found.", { status: 404, headers: h });
  if (r.status === 403) {
    h.set("Content-Type", "text/plain; charset=utf-8");
    return new Response(r.body, { status: 403, headers: h });
  }
  if (r.status === 503) {
    // Password hashing is full (CR2-R35.1): the fixed words, and when to try again.
    h.set("Content-Type", "text/plain; charset=utf-8");
    h.set("Retry-After", String(r.retryAfterSeconds));
    return new Response(r.body, { status: 503, headers: h });
  }
  h.set("Location", r.location);
  for (const c of r.setCookies) h.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers: h });
}

async function readOpsForm(req: Request): Promise<OpsSignInForm> {
  const data = await req.formData();
  const field = (k: string): string | undefined => {
    const v = data.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return { email: field("email"), password: field("password"), code: field("code") };
}

/** POST /api/ops/signin. */
export async function opsSignInRoute(req: Request): Promise<Response> {
  const config = loadConfig();
  const zone = zoneSettings(config);
  const ip = ipOf(req.headers.get("x-forwarded-for"));
  // The zone checks come first, so a refused request reads no form and opens no pool.
  if (!zone.enabled) return toOpsResponse({ status: 404 });
  const key = config.get("OPS_TOTP_KEY");
  if (key === undefined) return toOpsResponse({ status: 404 });
  const r = await handleOpsSignIn(
    {
      ...zone,
      allowedEmails: config.get("OPS_ALLOWED_EMAILS"),
      limiters,
      store: await opsAuthStore(),
      totpKey: secretBoxKey(key),
      now: systemNow,
      log,
    },
    { form: await readOpsForm(req), ip },
  );
  return toOpsResponse(r);
}

/** POST /api/ops/signout. */
export async function opsSignOutRoute(req: Request): Promise<Response> {
  const config = loadConfig();
  const zone = zoneSettings(config);
  if (!zone.enabled) return toOpsResponse({ status: 404 });
  const r = await handleOpsSignOut(
    { ...zone, store: await opsAuthStore(), now: systemNow, log },
    { cookieHeader: req.headers.get("cookie"), ip: ipOf(req.headers.get("x-forwarded-for")) },
  );
  return toOpsResponse(r);
}

/** The zone settings for pages that render without a session (the sign-in page): calls notFound() when the console is off. */
export function requireOpsZone(): void {
  if (!zoneSettings(loadConfig()).enabled) notFound();
}

/**
 * For /ops pages: the signed-in operator, or a redirect to /ops/signin (with the session-ended notice after an idle or
 * expired session). The console being off or an address off the list gives the not-found page; middleware normally
 * answers those first. A page cannot set cookies, so a closed session's cookies stay until the next sign-in replaces them.
 */
export async function requireOperator(): Promise<OperatorSession> {
  const config = loadConfig();
  const zone = zoneSettings(config);
  if (!zone.enabled) notFound();
  const h = await headers();
  const r = await operatorGate({ ...zone, store: await opsAuthStore(), now: systemNow }, { cookieHeader: h.get("cookie"), ip: ipOf(h.get("x-forwarded-for")) });
  if (r.ok) return r.operator;
  if (r.response.status === 303) redirect(r.response.location);
  notFound();
}

/** For /api/ops route handlers: the signed-in operator, or the Response to return (404, 403 or a 303 that clears the cookies). */
export async function operatorForRoute(req: Request): Promise<{ ok: true; operator: OperatorSession } | { ok: false; response: Response }> {
  const config = loadConfig();
  const zone = zoneSettings(config);
  if (!zone.enabled) return { ok: false, response: toOpsResponse({ status: 404 }) };
  const r = await operatorGate(
    { ...zone, store: await opsAuthStore(), now: systemNow },
    { cookieHeader: req.headers.get("cookie"), ip: ipOf(req.headers.get("x-forwarded-for")) },
  );
  return r.ok ? r : { ok: false, response: toOpsResponse(r.response) };
}
