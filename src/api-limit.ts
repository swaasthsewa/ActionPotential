// The per-workspace API limiter of the route helpers (CR-01 task 63.2; CR1-R56.3, CR1-R56.5, CR1-R56.6; design "Limits
// module"). requireSession() in src/auth-server.ts, which every workspace /api route calls for its session, asks apiLimit()
// once per request. Only /api paths count (isApiLimitedPath: never the sign-in routes, the operator zone or any of
// NEVER_LIMITED_ROUTES). The window is one minute per workspace in this process, sized from the plan's api_calls_minute,
// which is read at most once a minute per workspace. A hard limit refuses the request; a soft one lets it through (minute
// keys are never stored, so no overage row is written). No plan, or a plan that cannot be read: not limited.
// A refused request gets requireSession's { ok: false } with `limited`: a form route follows `redirect`, back to the page the
// form was on with the fixed code (CR2-R8.4, limitedFormRedirect), and a JSON route answers apiLimitResponse (429 with the
// words and Retry-After; CR2-R8.1). Both answers are pure and unit tested in src/platform/limits/api-refusal.ts.
import { logFailure } from "./web-log.ts";
import { workspaceClient } from "./web-data.ts";
import { systemNow } from "./platform/clock/index.ts";
import { withWorkspace } from "./platform/tenancy/index.ts";
import { limitFor, refusalText, type PlanLimits } from "./platform/limits/index.ts";
import { planLimits } from "./platform/limits/pg-store.ts";
import { createMinuteLimiter, createPlanLimitsCache, isApiLimitedPath } from "./platform/limits/minute-limiter.ts";
import { limitedFormRedirect, type ApiLimitRefusal } from "./platform/limits/api-refusal.ts";
import type { SessionInfo } from "./platform/auth/session.ts";

export { apiLimitResponse, type ApiLimitRefusal } from "./platform/limits/api-refusal.ts";

/** The browser's own headers of the request, for the form redirect: where the post came from. */
export interface RequestOrigin {
  referer: string | null;
  host: string | null;
}

const nowMs = (): number => systemNow().getTime();
const limiter = createMinuteLimiter(nowMs);
const plans = createPlanLimitsCache(async (ws) => withWorkspace(await workspaceClient(), ws, (tx) => planLimits(tx, ws)), nowMs);

/** Counts one request of the session's workspace on `path`; the refusal when a hard api_calls_minute limit is reached. */
export async function apiLimit(path: string | null, session: Pick<SessionInfo, "workspaceId" | "role">, from: RequestOrigin = { referer: null, host: null }): Promise<ApiLimitRefusal | null> {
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
  return { status: 429, text: r.text, retryAfterSeconds: hit.retryAfterSeconds, redirect: limitedFormRedirect({ path, referer: from.referer, host: from.host }) };
}
