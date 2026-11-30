// Worker process shell (AC-R33.4): claims due jobs and runs them. All dependencies are injected.
import { claim, runJob, systemScheduler, type RunDeps } from "./platform/jobs/index.ts";
import type { TxClient } from "./platform/tenancy/index.ts";

/** Drains due jobs, at most `limit` per call. Returns the number processed. */
export async function drain(client: TxClient, deps: RunDeps, limit = 100, stop: () => boolean = () => false): Promise<number> {
  // A renewal client without a scheduler means "renew on the real timer".
  const run: RunDeps = deps.renewClient && !deps.scheduler ? { ...deps, scheduler: systemScheduler } : deps;
  let n = 0;
  while (n < limit && !stop()) {
    const job = await claim(client, { maxAttempts: deps.maxAttempts, leaseSeconds: deps.leaseSeconds });
    if (!job) break;
    await runJob(client, job, run);
    n++;
  }
  return n;
}

export interface WorkerLoopOptions {
  client: TxClient;
  deps: RunDeps;
  /** Idle wait when no job is due, and the wait after a failed drain. */
  pollMs?: number;
  /** Resolves after `ms`, or early when the signal aborts. Injected so tests do not wait. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /** Claim or bookkeeping failure outside a handler (a handler failure goes to deps.onError). */
  onLoopError?: (e: unknown) => void;
}

/**
 * Claim loop (AC-R32.3, AC-R32.4). Drains due jobs, sleeps when idle, and returns after the signal aborts. The job in progress
 * finishes first and no new job is claimed, so a stop (SIGTERM) never abandons a claimed job. A failing claim is reported and
 * retried after `pollMs`, so a database outage does not end the process.
 */
export async function runWorker(o: WorkerLoopOptions): Promise<void> {
  const pollMs = o.pollMs ?? 1000;
  const stopping = () => o.signal.aborted;
  while (!stopping()) {
    let n = 0;
    try {
      n = await drain(o.client, o.deps, 100, stopping);
    } catch (e) {
      o.onLoopError?.(e);
    }
    if (n === 0 && !stopping()) await o.sleep(pollMs, o.signal);
  }
}

/** Aborts the controller on the first of the given signals. Returns a function that removes the listeners. */
export function abortOnSignals(
  controller: AbortController,
  target: { once(event: string, listener: () => void): unknown; off(event: string, listener: () => void): unknown },
  signals: string[] = ["SIGTERM", "SIGINT"],
): () => void {
  const onSignal = () => controller.abort();
  for (const s of signals) target.once(s, onSignal);
  return () => {
    for (const s of signals) target.off(s, onSignal);
  };
}

/** setTimeout that ends early on abort. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
