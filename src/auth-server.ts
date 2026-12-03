// Server wiring for the auth routes (task 11.1). UNVERIFIED: Next.js and pg are not installed here; the logic is in
// src/platform/auth (unit tested). One lazily built pool and two limiters per process (AC-R32.3: one Web process).
import { createPgClient, type PgClient } from "./pg-client.ts";
import { headers } from "next/headers";
import { loadConfig, nodeEnvFromEnv } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { createRateLimiter, type RateLimiter } from "./platform/security/rate-limit.ts";
import { clientIp, devFallbackIp } from "./platform/security/edge-guard.ts";
import { systemNow } from "./platform/clock/index.ts";
import { createPgAuthStore } from "./platform/auth/pg-store.ts";
import { isSameOriginRequest, sessionGate, type AuthForm, type AuthHandlerDeps, type AuthResponse } from "./platform/auth/handlers.ts";
import type { SessionInfo } from "./platform/auth/session.ts";
import { apiLimit, type ApiLimitRefusal } from "./api-limit.ts";
import { publicContact, signupOpen } from "./web-data.ts";
import { logFailure } from "./web-log.ts";

let pg: Promise<PgClient> | undefined;
const getPg = (): Promise<PgClient> => {
  // The auth pool connects as ap_web_login (AUTH_DATABASE_URL), never as ap_app, which the Worker uses (migration 0012).
  pg ??= createPgClient(loadConfig(), { urlKey: "AUTH_DATABASE_URL" }).catch((e) => {
    pg = undefined;
    throw e;
  });
  return pg;
};

const nowMs = (): number => systemNow().getTime();
// 10 tries per address per minute, separately for sign-in and sign-up, and 10 per email per minute for sign-in
// (provisional, pending owner confirmation; see docs/decisions.md).
const signInLimiter = createRateLimiter(10, 60_000, nowMs);
const signUpLimiter = createRateLimiter(10, 60_000, nowMs);
const emailLimiter = createRateLimiter(10, 60_000, nowMs);

export async function authDeps(kind: "signin" | "signup" | "signout"): Promise<AuthHandlerDeps> {
  const log = createLogger((line) => console.log(line));
  return {
    store: createPgAuthStore((await getPg()).client),
    now: systemNow,
    limiter: kind === "signup" ? signUpLimiter : signInLimiter,
    emailLimiter: kind === "signin" ? emailLimiter : undefined,
    log: (message, fields) => log.log("error", message, fields),
  };
}

// Each demo sign-in creates a whole Demo_Copy, so it has its own per-address limit: DEMO_SIGNIN_PER_MINUTE, default 30, so a
// judging team on one network is not blocked (CR1-R56.9, Addendum 16.12). Built on first use, when the config is read.
let demoLimiter: RateLimiter | undefined;

/** The ap_web_login client and limiter for Demo_Persona sign-in (task 25.2): demo_create_user and auth_create_session. */
export async function demoAuthDeps(): Promise<{ auth: PgClient["client"]; limiter: RateLimiter }> {
  demoLimiter ??= createRateLimiter(loadConfig().get("DEMO_SIGNIN_PER_MINUTE"), 60_000, nowMs);
  return { auth: (await getPg()).client, limiter: demoLimiter };
}

/** The ap_web_login client for the invite definers (invite_create_account, accept_invite; CR-01 task 52.2). */
export async function authLoginClient(): Promise<PgClient["client"]> {
  return (await getPg()).client;
}

/** Reads the posted form into plain fields; only the three known keys are taken. */
export async function readForm(req: Request): Promise<AuthForm> {
  const data = await req.formData();
  const field = (k: string): string | undefined => {
    const v = data.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return { email: field("email"), password: field("password"), workspaceName: field("workspaceName"), next: field("next") };
}

/** Null when there is no X-Forwarded-For entry outside `next dev`. A route handler has no socket address, so the request is then refused. */
export function requestIp(req: Request): string | null {
  return clientIp({ forwardedFor: req.headers.get("x-forwarded-for"), remoteIp: devFallbackIp(nodeEnvFromEnv()) });
}

/**
 * `limited`: the per-workspace API limiter refused this /api request (CR1-R56.3, src/api-limit.ts). A form route follows
 * `redirect` as for a missing session; a JSON route answers apiLimitResponse(limited).
 */
export type SessionGateResult = { ok: true; session: SessionInfo } | { ok: false; redirect: string; limited?: ApiLimitRefusal };

/**
 * The session of the current request, or the path to redirect to. Pages call this and `redirect()` on `ok: false`; every
 * workspace /api route calls it too, so this is where the per-workspace API limiter counts the request. The middleware's
 * x-ap-path names the path (a client's own header is replaced); pages and NEVER_LIMITED_ROUTES are never counted.
 */
export async function requireSession(): Promise<SessionGateResult> {
  const h = await headers();
  const gate = await sessionGate(await authDeps("signout"), h.get("cookie"));
  if (!gate.ok) return gate;
  const limited = await apiLimit(h.get("x-ap-path"), gate.session, { referer: h.get("referer"), host: h.get("host") });
  return limited ? { ok: false, redirect: limited.redirect, limited } : gate;
}

/**
 * The one sign-up rule (CR2-R8.2, D5): SIGNUP_OPEN through signupOpen() in src/web-data.ts, read by /signup, /signin and
 * POST /api/auth/signup (and /pricing). A config that cannot be read keeps sign-up closed.
 */
export function signUpOpen(): boolean {
  try {
    return signupOpen();
  } catch (e) {
    logFailure("signup rule", e);
    return false;
  }
}

/** PUBLIC_CONTACT_EMAIL for the closed /signup notice, or null when it is not set or cannot be read. */
export function publicContactOrNull(): string | null {
  try {
    return publicContact();
  } catch (e) {
    logFailure("signup contact", e);
    return null;
  }
}

/** True for a post from another site (CR2-R8.5): isSameOriginRequest reads Origin, Host and Sec-Fetch-Site. */
export function crossSite(req: Request): boolean {
  return !isSameOriginRequest(req.headers);
}

export function toResponse(r: AuthResponse): Response {
  const headers = new Headers({ Location: r.location, "Cache-Control": "no-store" });
  if (r.setCookie) headers.append("Set-Cookie", r.setCookie);
  return new Response(null, { status: r.status, headers });
}
