// Worker process shell (AC-R33.4): claims due jobs and runs them. All dependencies are injected.
import { claim, runJob, type RunDeps } from "./platform/jobs/index.ts";
import type { TxClient } from "./platform/tenancy/index.ts";

/** Drains due jobs, at most `limit` per call. Returns the number processed. */
export async function drain(client: TxClient, deps: RunDeps, limit = 100): Promise<number> {
  let n = 0;
  while (n < limit) {
    const job = await claim(client, { maxAttempts: deps.maxAttempts, leaseSeconds: deps.leaseSeconds });
    if (!job) break;
    await runJob(client, job, deps);
    n++;
  }
  return n;
}
