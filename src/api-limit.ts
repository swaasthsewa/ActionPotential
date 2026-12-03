// The per-workspace API limiter of the route helpers (CR-01 task 63.2; CR1-R56.3, CR1-R56.5, CR1-R56.6; design "Limits
// module"). requireSession() in src/auth-server.ts, which every workspace /api route calls for its session, asks apiLimit()
// once per request. Only /api paths count (isApiLimitedPath: never the sign-in routes, the operator zone or any of
// NEVER_LIMITED_ROUTES). The window is one minute per workspace in this process, sized from the plan's api_calls_minute,
// which is read at most once a minute per workspace. A hard limit refuses the request; a soft one lets it through (minute
// keys are never stored, so no overage row is written). No plan, or a plan that cannot be read: not limited.
// A refused request gets requireSession's { ok: false } with `limited`: a form route follows `redirect` (Today, whose
// LimitRefusalNotice shows the words for the fixed code), a JSON route answers apiLimitResponse (429 with the words and
// Retry-After).
import { logFailure } from "./web-log.ts";
import { workspaceClient } from "./web-data.ts";
import { systemNow } from "./platform/clock/index.ts";
import { withWorkspace } from "./platform/tenancy/index.ts";
import { limitFor, refusalText, type PlanLimits } from "./platform/limits/index.ts";
import { planLimits } from "./platform/limits/pg-store.ts";
import { createMinuteLimiter, createPlanLimitsCache, isApiLimitedPath } from "./platform/limits/minute-limiter.ts";
import { limitErrorCode } from "./views/limit-notices.ts";
import type { SessionInfo } from "./platform/auth/session.ts";

export interface ApiLimitRefusal {
  status: 429;
  /** Why, when it resets and what to do (refusalText). */
  text: string;
  retryAfterSeconds: number;
  /** Where a form route sends the browser: Today with the fixed code. */
  redirect: string;
}

const nowMs = (): number => systemNow().getTime();
const limiter = createMinuteLimiter(nowMs);
const plans = createPlanLimitsCache(async (ws) => withWorkspace(await workspaceClient(), ws, (tx) => planLimits(tx, ws)), nowMs);

/** Counts one request of the session's workspace on `path`; the refusal when a hard api_calls_minute limit is reached. */
export async function apiLimit(path: string | null, session: Pick<SessionInfo, "workspaceId" | "role">): Promise<ApiLimitRefusal | null> {
  if (!path || !isApiLimitedPath(path)) return null;
  let limits: PlanLimits | null;
  try {
    limits = await plans.get(session.workspaceId);
  } catch (e) {
    logFailure("api limit plan", e);
    return null;
  }
  const hit = limiter.hit(`api:${session.workspaceId}`, limitFor(limits, "api_calls_minute"));
  if (hit.outcome !== "refuse" || hit.limit === null) return null;
  const r = refusalText({ key: "api_calls_minute", limit: hit.limit, used: hit.limit, adding: 1, now: systemNow(), owner: session.role === "owner" });
  return { status: 429, text: r.text, retryAfterSeconds: hit.retryAfterSeconds, redirect: `/?error=${limitErrorCode("api_calls_minute")}` };
}

/** The JSON answer of a refused request, for the routes that answer JSON (the Expo sync, the draft check, the key island). */
export function apiLimitResponse(l: ApiLimitRefusal): Response {
  return new Response(JSON.stringify({ ok: false, code: limitErrorCode("api_calls_minute"), message: l.text }), {
    status: l.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": String(l.retryAfterSeconds) },
  });
}
