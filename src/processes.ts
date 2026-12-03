// The Worker process's loops (task 8.5, AC-R32.3, AC-R32.4; CR-02 W3-L2, CR2-R36.2): the claim loop and the `worker` heartbeat.
// The Scheduler is its own process since CR-02 (src/main-scheduler.ts: ticks, the session purge and the `scheduler` heartbeat),
// so only one container claims jobs. Everything is injected so the wiring is tested with fakes; src/main-worker.ts supplies
// the real pool, config and signals.
import type { Composition } from "./composition.ts";
import type { RunDeps } from "./platform/jobs/index.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { runWorker } from "./worker.ts";
import { runHeartbeat, type HeartbeatStore } from "./platform/heartbeat/index.ts";

export interface ProcessOptions {
  composition: Pick<Composition, "handlers">;
  /** Autocommitting client (a pool) for claim, with `scoped` for one transaction per workspace scope. */
  client: TxClient;
  /** Separate pooled client for lease renewal, never the handler's transaction connection. */
  renewClient?: RunDeps["renewClient"];
  now: () => Date;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  onError: (what: "worker" | "job" | "heartbeat", e: unknown, workspaceId?: string) => void;
  /** Writes the `worker` heartbeat every 30 seconds (CR1-R54.1). Omit to skip. */
  heartbeat?: { store: Pick<HeartbeatStore, "beat">; instance: string; commit: string; intervalMs?: number };
  pollMs?: number;
}

/**
 * Runs the Worker loop and the optional heartbeat until `signal` aborts. Resolves when both have returned; the job in progress
 * finishes first (see runWorker). Each loop catches its own errors, so one does not end the other.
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
  ];
  const hb = o.heartbeat;
  if (hb) {
    loops.push(
      runHeartbeat({
        store: hb.store,
        processes: ["worker"],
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
