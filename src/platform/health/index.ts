// Health response (AC-R32.1, AC-R32.2, AC-R27.2): Web process and database reachability. The body holds no personal
// data, no connection string and no error text, because the route is public.
export interface HealthDeps {
  /** Resolves when the database answers a trivial query; rejects or hangs otherwise. */
  pingDatabase: () => Promise<void>;
  timeoutMs?: number;
  /** Called with the failure so the route can log it. Never put its text in the response. */
  onError?: (e: unknown) => void;
}

export interface HealthBody {
  status: "ok" | "degraded";
  web: "up";
  database: "up" | "down";
}

export interface HealthResult {
  status: 200 | 503;
  body: HealthBody;
}

export const DEFAULT_HEALTH_TIMEOUT_MS = 2_000;

export async function checkHealth(deps: HealthDeps): Promise<HealthResult> {
  const ms = deps.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("database ping timed out")), ms);
  });
  try {
    await Promise.race([deps.pingDatabase(), timeout]);
    return { status: 200, body: { status: "ok", web: "up", database: "up" } };
  } catch (e) {
    deps.onError?.(e);
    return { status: 503, body: { status: "degraded", web: "up", database: "down" } };
  } finally {
    clearTimeout(timer);
  }
}
