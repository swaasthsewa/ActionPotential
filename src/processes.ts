// Starts the Worker and Scheduler loops in one process (task 8.5, AC-R32.3, AC-R32.4). Everything is injected so the wiring is
// tested with fakes; src/main-worker.ts supplies the real pool, config and signals. UNVERIFIED against Postgres and S3.
import type { Composition } from "./composition.ts";
import type { RunDeps } from "./platform/jobs/index.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { runWorker } from "./worker.ts";
import { runScheduler } from "./scheduler.ts";
import { runHeartbeat, type HeartbeatStore } from "./platform/heartbeat/index.ts";

export interface ProcessOptions {
  composition: Pick<Composition, "handlers" | "schedules">;
  /** Autocommitting client (a pool): claim, enqueue and listing each run as their own statement or transaction. */
  client: TxClient;
  /** Separate pooled client for lease renewal, never the handler's transaction connection. */
  renewClient?: RunDeps["renewClient"];
  listWorkspaceIds: () => Promise<string[]>;
  now: () => Date;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  onError: (what: "worker" | "scheduler" | "job" | "purge" | "heartbeat", e: unknown, workspaceId?: string) => void;
  /** Runs purge_expired_sessions() (migration 0012) on this interval. Omit to skip. */
  purgeSessionsEveryMs?: number;
  /** Writes the `worker` and `scheduler` heartbeats every 30 seconds (CR1-R54.1), as this process runs both loops. Omit to skip. */
  heartbeat?: { store: Pick<HeartbeatStore, "beat">; instance: string; commit: string; intervalMs?: number };
  pollMs?: number;
  intervalMs?: number;
}

/** Calls `fn` now and then every `everyMs` until the signal aborts. A failure is reported and the loop continues. */
async function every(fn: () => Promise<unknown>, everyMs: number, o: Pick<ProcessOptions, "sleep" | "signal" | "onError">): Promise<void> {
  while (!o.signal.aborted) {
    try {
      await fn();
    } catch (e) {
      o.onError("purge", e);
    }
    if (!o.signal.aborted) await o.sleep(everyMs, o.signal);
  }
}

/**
 * Runs the Worker loop, the Scheduler loop, the optional session purge and the optional heartbeat until `signal` aborts. Resolves when all have
 * returned; the job in progress finishes first (see runWorker). Each loop catches its own errors, so one does not end the others.
 */
export async function runProcesses(o: ProcessOptions): Promise<void> {
  const deps: RunDeps = {
    handlers: o.composition.handlers,
    now: o.now,
    renewClient: o.renewClient,
    onError: (job, e) => o.onError("job", e, job.workspaceId),
  };
  const loops: Promise<void>[] = [
    runWorker({ client: o.client, deps, pollMs: o.pollMs, sleep: o.sleep, signal: o.signal, onLoopError: (e) => o.onError("worker", e) }),
    runScheduler({
      client: o.client,
      schedules: o.composition.schedules,
      listWorkspaceIds: o.listWorkspaceIds,
      now: o.now,
      intervalMs: o.intervalMs,
      sleep: o.sleep,
      signal: o.signal,
      onLoopError: (e, id) => o.onError("scheduler", e, id),
    }),
  ];
  const purgeMs = o.purgeSessionsEveryMs;
  if (purgeMs) loops.push(every(() => o.client.query("SELECT purge_expired_sessions()"), purgeMs, o));
  const hb = o.heartbeat;
  if (hb) {
    loops.push(
      runHeartbeat({
        store: hb.store,
        processes: ["worker", "scheduler"],
        instance: hb.instance,
        commit: hb.commit,
        now: o.now,
        sleep: o.sleep,
        signal: o.signal,
        intervalMs: hb.intervalMs,
        onError: (e) => o.onError("heartbeat", e),
      }),
    );
  }
  await Promise.all(loops);
}
