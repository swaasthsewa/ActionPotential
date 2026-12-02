// Server wiring for the auth routes (task 11.1). UNVERIFIED: Next.js and pg are not installed here; the logic is in
// src/platform/auth (unit tested). One lazily built pool and two limiters per process (AC-R32.3: one Web process).
import { createPgClient, type PgClient } from "./pg-client.ts";
import { headers } from "next/headers";
import { loadConfig, nodeEnvFromEnv } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { createRateLimiter } from "./platform/security/rate-limit.ts";
import { clientIp, devFallbackIp } from "./platform/security/edge-guard.ts";
import { systemNow } from "./platform/clock/index.ts";
import { createPgAuthStore } from "./platform/auth/pg-store.ts";
import { isSameOrigin, sessionGate, type AuthForm, type AuthHandlerDeps, type AuthResponse } from "./platform/auth/handlers.ts";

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

// Each demo sign-in creates a whole Demo_Copy, so it has its own, tighter per-address limit (provisional; docs/decisions.md).
const demoLimiter = createRateLimiter(5, 60_000, nowMs);

/** The ap_web_login client and limiter for Demo_Persona sign-in (task 25.2): demo_create_user and auth_create_session. */
export async function demoAuthDeps(): Promise<{ auth: PgClient["client"]; limiter: typeof demoLimiter }> {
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
  return { email: field("email"), password: field("password"), workspaceName: field("workspaceName") };
}

/** Null when there is no X-Forwarded-For entry outside `next dev`. A route handler has no socket address, so the request is then refused. */
export function requestIp(req: Request): string | null {
  return clientIp({ forwardedFor: req.headers.get("x-forwarded-for"), remoteIp: devFallbackIp(nodeEnvFromEnv()) });
}

/** For server components: the session of the current request, or the path to redirect to. Pages call this and `redirect()` on `ok: false`. */
export async function requireSession(): Promise<Awaited<ReturnType<typeof sessionGate>>> {
  return sessionGate(await authDeps("signout"), (await headers()).get("cookie"));
}

export function crossSite(req: Request): boolean {
  return !isSameOrigin(req.headers.get("origin"), req.headers.get("host"));
}

export function toResponse(r: AuthResponse): Response {
  const headers = new Headers({ Location: r.location, "Cache-Control": "no-store" });
  if (r.setCookie) headers.append("Set-Cookie", r.setCookie);
  return new Response(null, { status: r.status, headers });
}
