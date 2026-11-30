// Scheduler jobs (AC-R32.6, AC-R13.2b): the daily stall detection and revival scoring job, and the hourly deletion of
// Demo_Copies that have reached 24 hours. Schedules only enqueue (src/scheduler.ts); the handlers run in the Worker.
import type { Schedule } from "../../scheduler.ts";
import type { Handler } from "../../platform/jobs/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { now } from "../../platform/clock/index.ts";
import { detectStalled, score, stallReason, type Opportunity } from "../revival/index.ts";

export const REVIVAL_QUEUE = "revival_daily";
export const DEMO_CLEANUP_QUEUE = "demo_cleanup";
export const DEMO_COPY_TTL_HOURS = 24;

const p2 = (n: number): string => String(n).padStart(2, "0");
const day = (d: Date): string => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;

/** One job per UTC day, for example `daily:2026-12-01`. */
export const dailyRevival: Schedule = { queue: REVIVAL_QUEUE, keyFor: (at) => `daily:${day(at)}` };
/** One job per UTC hour, for example `hourly:2026-12-01T09`. */
export const hourlyDemoCleanup: Schedule = { queue: DEMO_CLEANUP_QUEUE, keyFor: (at) => `hourly:${day(at)}T${p2(at.getUTCHours())}` };
export const schedulerJobSchedules: Schedule[] = [dailyRevival, hourlyDemoCleanup];

export interface RevivalJobStore {
  /** The workspace's clock offset and stall window. */
  context(workspaceId: string): Promise<WorkspaceContext & { stallWindowDays: number }>;
  listOpen(workspaceId: string): Promise<Opportunity[]>;
  saveAssessment(workspaceId: string, id: string, a: { stallReason: string; revivalScore: number }): Promise<void>;
}

export interface RevivalJobDeps {
  store: RevivalJobStore;
  gateway: Gateway;
  /** System time; the workspace clock offset is applied on top. */
  system?: () => Date;
}

/** Aggregates per-item failures so one bad item does not stop the rest, then fails the job so it retries. */
function failIfAny(what: string, failures: string[]): void {
  if (failures.length > 0) throw new Error(`${what} failed for ${failures.length} item(s): ${failures.join("; ")}`);
}

/** AC-R32.6, AC-R10.1, AC-R10.3a: finds stalled open Opportunities, reads the stall reason, scores and saves. */
export function revivalDailyHandler(deps: RevivalJobDeps): Handler {
  return async (job) => {
    const ws = job.workspaceId;
    const ctx = await deps.store.context(ws);
    const at = now(ctx, deps.system);
    const stalled = detectStalled(await deps.store.listOpen(ws), ctx, ctx.stallWindowDays, deps.system);
    const failures: string[] = [];
    for (const opp of stalled) {
      try {
        const reading = await stallReason(deps.gateway, opp, ctx);
        const result = score(opp, reading.reason, at);
        await deps.store.saveAssessment(ws, opp.id, { stallReason: reading.reason, revivalScore: result.score });
      } catch (e) {
        failures.push(`${opp.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    failIfAny("revival scoring", failures);
  };
}

export interface DemoCopyStore {
  /** Ids of Demo_Copies whose expiry is at or before `at`. */
  listExpired(at: Date): Promise<string[]>;
  delete(id: string): Promise<void>;
}

export interface DemoCleanupDeps {
  store: DemoCopyStore;
  now: () => Date;
}

/**
 * AC-R13.2b: deletes Demo_Copies at or past their expiry (24 hours after creation). The job's own workspace is skipped so the
 * job row is not deleted under the running handler; another workspace's hourly job removes it. One failing copy does not
 * stop the others; the job then fails and retries only what is left.
 */
export function demoCleanupHandler(deps: DemoCleanupDeps): Handler {
  return async (job) => {
    const failures: string[] = [];
    for (const id of await deps.store.listExpired(deps.now())) {
      if (id === job.workspaceId) continue;
      try {
        await deps.store.delete(id);
      } catch (e) {
        failures.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    failIfAny("demo cleanup", failures);
  };
}
