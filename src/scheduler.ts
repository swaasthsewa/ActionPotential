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
