// Health response (AC-R32.1, AC-R32.2, AC-R27.2, CR1-R54.1, CR-O02): Web process and database reachability, and the Worker
// and Scheduler from their heartbeats. The body holds no personal data, no connection string, no instance or commit and no
// error text, because the route is public.
import type { ProcessStatus } from "../heartbeat/index.ts";

export interface HealthDeps {
  /** Resolves when the database answers a trivial query; rejects or hangs otherwise. */
  pingDatabase: () => Promise<void>;
  /**
   * The Worker and Scheduler status from their newest heartbeats (src/platform/heartbeat, readStatuses). Asked only when the
   * database answered, with the same timeout. Omit it and the body has no worker or scheduler fields.
   */
  processes?: () => Promise<Record<"worker" | "scheduler", ProcessStatus>>;
  timeoutMs?: number;
  /** Called with the failure so the route can log it. Never put its text in the response. */
  onError?: (e: unknown) => void;
}

/**
 * `status` and the HTTP status follow the database only, as before: the deploy check and the host alarm restart or roll back
 * the Web on a 503, and a stopped Worker is not fixed by that. worker and scheduler are reported beside it.
 */
export interface HealthBody {
  status: "ok" | "degraded";
  web: "up";
  database: "up" | "down";
  worker?: ProcessStatus;
  scheduler?: ProcessStatus;
}

export interface HealthResult {
  status: 200 | 503;
  body: HealthBody;
}

export const DEFAULT_HEALTH_TIMEOUT_MS = 2_000;

/** Resolves with `p`, or rejects after `ms`. The timer is always cleared. */
async function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const DOWN = { worker: "down", scheduler: "down" } as const;

export async function checkHealth(deps: HealthDeps): Promise<HealthResult> {
  const ms = deps.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  try {
    await within(deps.pingDatabase(), ms, "database ping");
  } catch (e) {
    deps.onError?.(e);
    // With the database unreachable no heartbeat can be read, so no process is shown as up.
    return { status: 503, body: { status: "degraded", web: "up", database: "down", ...(deps.processes ? DOWN : {}) } };
  }
  const body: HealthBody = { status: "ok", web: "up", database: "up" };
  if (deps.processes) {
    try {
      const p = await within(deps.processes(), ms, "heartbeat read");
      body.worker = p.worker === "up" ? "up" : "down";
      body.scheduler = p.scheduler === "up" ? "up" : "down";
    } catch (e) {
      deps.onError?.(e);
      Object.assign(body, DOWN);
    }
  }
  return { status: 200, body };
}
