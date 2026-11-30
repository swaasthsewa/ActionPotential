// Server wiring for the auth routes (task 11.1). UNVERIFIED: Next.js and pg are not installed here; the logic is in
// src/platform/auth (unit tested). One lazily built pool and two limiters per process (AC-R32.3: one Web process).
import { createPgClient, type PgClient } from "./pg-client.ts";
import { loadConfig } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { createRateLimiter } from "./platform/security/rate-limit.ts";
import { clientIp } from "./platform/security/edge-guard.ts";
import { systemNow } from "./platform/clock/index.ts";
import { createPgAuthStore } from "./platform/auth/pg-store.ts";
import { isSameOrigin, type AuthForm, type AuthHandlerDeps, type AuthResponse } from "./platform/auth/handlers.ts";

let pg: Promise<PgClient> | undefined;
const getPg = (): Promise<PgClient> => {
  pg ??= createPgClient(loadConfig()).catch((e) => {
    pg = undefined;
    throw e;
  });
  return pg;
};

const nowMs = (): number => systemNow().getTime();
// 10 tries per address per minute, separately for sign-in and sign-up (my guess; see docs/decisions.md).
const signInLimiter = createRateLimiter(10, 60_000, nowMs);
const signUpLimiter = createRateLimiter(10, 60_000, nowMs);

export async function authDeps(kind: "signin" | "signup" | "signout"): Promise<AuthHandlerDeps> {
  const log = createLogger((line) => console.log(line));
  return {
    store: createPgAuthStore((await getPg()).client),
    now: systemNow,
    limiter: kind === "signup" ? signUpLimiter : signInLimiter,
    log: (message, fields) => log.log("error", message, fields),
  };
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

export function requestIp(req: Request): string {
  return clientIp({ forwardedFor: req.headers.get("x-forwarded-for") });
}

export function crossSite(req: Request): boolean {
  return !isSameOrigin(req.headers.get("origin"), req.headers.get("host"));
}

export function toResponse(r: AuthResponse): Response {
  const headers = new Headers({ Location: r.location, "Cache-Control": "no-store" });
  if (r.setCookie) headers.append("Set-Cookie", r.setCookie);
  return new Response(null, { status: r.status, headers });
}
