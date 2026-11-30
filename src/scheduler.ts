// Scheduler process shell (AC-R14.5): only enqueues jobs; the Worker runs them.
import { enqueue, type JobInput } from "./platform/jobs/index.ts";
import { withWorkspace, type TxClient } from "./platform/tenancy/index.ts";

export interface Schedule {
  queue: string;
  /** Returns the idempotency key for this tick, for example `daily:2026-12-01`. */
  keyFor(at: Date): string;
}

/** Enqueues one job per schedule for a workspace. Re-running the same tick enqueues nothing new. */
export async function tick(client: TxClient, workspaceId: string, schedules: Schedule[], at: Date): Promise<number> {
  let inserted = 0;
  await withWorkspace(client, workspaceId, async (tx) => {
    for (const s of schedules) {
      const job: JobInput = { workspaceId, queue: s.queue };
      if (await enqueue(tx, job, s.keyFor(at))) inserted++;
    }
  });
  return inserted;
}

export interface SchedulerLoopOptions {
  client: TxClient;
  schedules: Schedule[];
  /**
   * Workspace ids to tick. RLS hides other workspaces from the app role, so the real source is a SECURITY DEFINER function that
   * does not exist yet (see docs/decisions.md, "Scheduler workspace listing"). Injected until the owner decides.
   */
  listWorkspaceIds: () => Promise<string[]>;
  now: () => Date;
  intervalMs?: number;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /** A failed tick for one workspace or a failed listing. Carries the workspace id, never row content. */
  onLoopError?: (e: unknown, workspaceId?: string) => void;
}

/**
 * Tick loop (AC-R32.3). Enqueues for every workspace each interval until the signal aborts. Idempotency keys make a repeated
 * tick, or two Scheduler processes, enqueue each job once. One failing workspace does not stop the others.
 */
export async function runScheduler(o: SchedulerLoopOptions): Promise<void> {
  const intervalMs = o.intervalMs ?? 60_000;
  while (!o.signal.aborted) {
    let ids: string[] = [];
    try {
      ids = await o.listWorkspaceIds();
    } catch (e) {
      o.onLoopError?.(e);
    }
    for (const id of ids) {
      if (o.signal.aborted) break;
      try {
        await tick(o.client, id, o.schedules, o.now());
      } catch (e) {
        o.onLoopError?.(e, id);
      }
    }
    if (!o.signal.aborted) await o.sleep(intervalMs, o.signal);
  }
}
