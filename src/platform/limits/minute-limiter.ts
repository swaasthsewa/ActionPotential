// The per-minute plan limits (CR-01 task 63.2; CR1-R56.3, CR1-R56.5, CR1-R56.7; design "Limits module"): mcp_calls_minute per
// MCP key in the MCP_Server and api_calls_minute per workspace in the route helpers. Like the other limiters (AC-R32.3), the
// count is per process and is never stored (KEY_CLASS "minute"): a fixed one-minute window per key, sized from the plan.
//   hard   the call past the value is refused until the window ends.
//   soft   it goes ahead; the minute's count goes on past the value and the hit says how far (overage), for the log line.
//   none   a workspace with no plan, or a plan that does not list the key, is not limited, and nothing is counted.
// The plan is read through a small per-process cache (createPlanLimitsCache), so a busy workspace costs one plan read a minute,
// not one per request. A new plan is therefore in force within a minute of being assigned.
import { check, isNeverLimitedPath, type Limit, type LimitOutcome, type PlanLimits } from "./index.ts";

export const MINUTE_MS = 60_000;
const SWEEP_EVERY = 64;

export interface MinuteHit {
  outcome: LimitOutcome;
  /** The limit's value, or null when the key is not limited. */
  limit: number | null;
  /** The count in this window, with this call when it went ahead. */
  used: number;
  /** How far past a soft limit this window is (0 otherwise). */
  overage: number;
  /** Seconds until the window ends; 0 when the call went ahead. */
  retryAfterSeconds: number;
}

export interface MinuteLimiter {
  hit(key: string, limit: Limit | null): MinuteHit;
}

/** A fixed one-minute window per key. At most `maxKeys` live windows; past that the oldest ended ones are swept first. */
export function createMinuteLimiter(nowMs: () => number, maxKeys = 10_000): MinuteLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  let hits = 0;
  const sweep = (t: number) => {
    for (const [k, w] of windows) if (t - w.start >= MINUTE_MS) windows.delete(k);
  };
  return {
    hit(key, limit) {
      if (!limit) return { outcome: "allow", limit: null, used: 0, overage: 0, retryAfterSeconds: 0 };
      const t = nowMs();
      if (++hits % SWEEP_EVERY === 0 || windows.size >= maxKeys) sweep(t);
      let w = windows.get(key);
      if (!w || t - w.start >= MINUTE_MS) {
        // Still full of live windows: this key is not counted rather than evicting another one (it fails open, like a
        // plan that cannot be read; the edge guard's per-address limits still apply).
        if (!w && windows.size >= maxKeys) return { outcome: "allow", limit: limit.value, used: 0, overage: 0, retryAfterSeconds: 0 };
        w = { start: t, count: 0 };
        windows.set(key, w);
      }
      const c = check({ limit, used: w.count, adding: 1 });
      if (c.outcome === "refuse") return { outcome: "refuse", limit: limit.value, used: w.count, overage: 0, retryAfterSeconds: Math.max(1, Math.ceil((w.start + MINUTE_MS - t) / 1000)) };
      w.count += 1;
      return { outcome: c.outcome, limit: limit.value, used: w.count, overage: Math.max(0, w.count - limit.value), retryAfterSeconds: 0 };
    },
  };
}

/**
 * Whether a request path counts against api_calls_minute: the workspace's /api routes, not the sign-in routes (/api/auth/*,
 * which make or end a session), not the operator zone (/api/ops/*, its own sessions and limits), and never one of
 * NEVER_LIMITED_ROUTES (CR1-R56.6, CR1-P10). Pages are not counted: the limit is on actions.
 */
export function isApiLimitedPath(path: string): boolean {
  if (!path.startsWith("/api/")) return false;
  if (path.startsWith("/api/auth/") || path.startsWith("/api/ops/") || path === "/api/health") return false;
  return !isNeverLimitedPath(path);
}

export interface PlanLimitsCache {
  /** The workspace's plan limits, at most `ttlMs` old; null when it has no plan. A failed read is not cached. */
  get(workspaceId: string): Promise<PlanLimits | null>;
}

export function createPlanLimitsCache(load: (workspaceId: string) => Promise<PlanLimits | null>, nowMs: () => number, ttlMs = MINUTE_MS, maxKeys = 10_000): PlanLimitsCache {
  const entries = new Map<string, { at: number; value: Promise<PlanLimits | null> }>();
  return {
    get(ws) {
      const t = nowMs();
      const hit = entries.get(ws);
      if (hit && t - hit.at < ttlMs) return hit.value;
      if (entries.size >= maxKeys) for (const [k, e] of entries) if (t - e.at >= ttlMs) entries.delete(k);
      const value = load(ws);
      // Concurrent requests share the one read; a failure is dropped so the next request reads again.
      value.catch(() => entries.get(ws)?.value === value && entries.delete(ws));
      if (entries.size < maxKeys) entries.set(ws, { at: t, value });
      return value;
    },
  };
}
