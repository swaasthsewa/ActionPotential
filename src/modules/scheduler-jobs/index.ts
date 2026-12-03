// Scheduler jobs (AC-R32.6, AC-R13.2b, CR1-R34.4): the daily stall detection and revival scoring job, the hourly deletion of
// Demo_Copies that have reached 24 hours, the daily purge of unconfirmed card photos and the hourly signed Ledger_Checkpoint
// (AC-R12.8, AC-R32.7). Schedules only enqueue (src/scheduler.ts); the handlers run in the Worker.
import type { Schedule } from "../../scheduler.ts";
import { staged, type Handler, type StagedHandler } from "../../platform/jobs/index.ts";
import type { Gateway } from "../../platform/ai-gateway/index.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { now } from "../../platform/clock/index.ts";
import { detectStalled, score, stallReason, type Opportunity } from "../revival/index.ts";
import { CARD_PHOTO_PURGE_QUEUE } from "../capture/photo-purge.ts";
import { hourlyLedgerCheckpoint } from "../consent/checkpoint/index.ts";

export const REVIVAL_QUEUE = "revival_daily";
export const DEMO_CLEANUP_QUEUE = "demo_cleanup";
export const DEMO_COPY_TTL_HOURS = 24;

const p2 = (n: number): string => String(n).padStart(2, "0");
const day = (d: Date): string => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;

/** One job per UTC day, for example `daily:2026-12-01`. */
export const dailyRevival: Schedule = { queue: REVIVAL_QUEUE, keyFor: (at) => `daily:${day(at)}` };
/** One job per UTC hour, for example `hourly:2026-12-01T09`. */
export const hourlyDemoCleanup: Schedule = { queue: DEMO_CLEANUP_QUEUE, keyFor: (at) => `hourly:${day(at)}T${p2(at.getUTCHours())}` };
/** One job per UTC day: delete unconfirmed card photos older than 7 days (src/modules/capture/photo-purge.ts, CR1-R34.4). */
export const dailyCardPhotoPurge: Schedule = { queue: CARD_PHOTO_PURGE_QUEUE, keyFor: (at) => `daily:${day(at)}` };
/** The hourly signed Ledger_Checkpoint (src/modules/consent/checkpoint, AC-R12.8, AC-R32.7). */
export { hourlyLedgerCheckpoint, LEDGER_CHECKPOINT_QUEUE } from "../consent/checkpoint/index.ts";
export const schedulerJobSchedules: Schedule[] = [dailyRevival, hourlyDemoCleanup, dailyCardPhotoPurge, hourlyLedgerCheckpoint];
/**
 * The opt-in morning brief (CR-02 W2-D4, src/modules/scheduler-jobs/brief.ts): a check every 15 minutes and the day's send job.
 * Kept out of schedulerJobSchedules until the Worker registers morningBriefHandlers (src/composition.ts), so a check is never
 * enqueued without its handler.
 */
export {
  MORNING_BRIEF_CHECK_QUEUE,
  MORNING_BRIEF_SEND_QUEUE,
  morningBriefCheck,
  morningBriefHandlers,
  type BriefJobDeps,
} from "./brief.ts";
export { createPgBriefJobStore } from "./brief-pg-store.ts";

export interface RevivalJobStore {
  /** The workspace's clock offset and stall window. */
  context(workspaceId: string): Promise<WorkspaceContext & { stallWindowDays: number }>;
  listOpen(workspaceId: string): Promise<Opportunity[]>;
  /** `stallReasonSimulated`: a Simulator port read the stall reason (CR1-R14.1). */
  saveAssessment(workspaceId: string, id: string, a: { stallReason: string; revivalScore: number; stallReasonSimulated?: boolean }): Promise<void>;
}

export interface RevivalJobDeps {
  store: RevivalJobStore;
  gateway: Gateway;
  /** System time; the workspace clock offset is applied on top. */
  system?: () => Date;
}

/** Pages per cleanup run. Each page widens the query by the skip list, so the cap bounds the cost; the next hourly run continues. */
export const MAX_CLEANUP_PAGES = 50;
export const MAX_REPORTED_FAILURES = 5;
/** Aggregates per-item failures so one bad item does not stop the rest, then fails the job so it retries. */
function failIfAny(what: string, failures: string[]): void {
  if (failures.length === 0) return;
  const shown = failures.slice(0, MAX_REPORTED_FAILURES).join("; ");
  const more = failures.length > MAX_REPORTED_FAILURES ? `; and ${failures.length - MAX_REPORTED_FAILURES} more` : "";
  throw new Error(`${what} failed for ${failures.length} item(s): ${shown}${more}`);
}

/**
 * AC-R32.6, AC-R10.1, AC-R10.3a: finds stalled open Opportunities, reads the stall reason, scores and saves. Staged (CR-02 W3-L1,
 * CR2-R36.1): the stores read and save in short transactions of their own, and each stall reason is an AI step with no
 * transaction open, kept on the job row, so a retry after one failure asks the AI only about the opportunities not read yet.
 */
export function revivalDailyHandler(deps: RevivalJobDeps): StagedHandler {
  return staged(async (job, scope) => {
    const ws = job.workspaceId;
    const ctx = await deps.store.context(ws);
    const at = now(ctx, deps.system);
    const stalled = detectStalled(await deps.store.listOpen(ws), ctx, ctx.stallWindowDays, deps.system);
    const failures: string[] = [];
    for (const opp of stalled) {
      try {
        const reading = await scope.step(`stall:${opp.id}`, () => stallReason(deps.gateway, opp, ctx));
        const result = score(opp, reading.reason, at);
        await deps.store.saveAssessment(ws, opp.id, { stallReason: reading.reason, revivalScore: result.score, stallReasonSimulated: reading.simulated });
      } catch (e) {
        failures.push(`${opp.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    failIfAny("revival scoring", failures);
  });
}

/** Thrown by `DemoCopyStore.delete` when the copy is already gone, so concurrent or repeated runs are harmless. */
export class DemoCopyGone extends Error {
  constructor() {
    super("demo copy already deleted");
    this.name = "DemoCopyGone";
  }
}

/** Thrown by `DemoCopyStore.delete` when the database clock says the copy is not yet expired (app and database clocks differ slightly). Not a failure: a later run takes it. */
export class DemoCopyNotDue extends Error {
  constructor() {
    super("demo copy not yet expired by the database clock");
    this.name = "DemoCopyNotDue";
  }
}

export interface DemoCopyStore {
  /** Ids of Demo_Copies whose expiry is at or before `at`, oldest first, never including `skip`. May return a bounded page. */
  listExpired(at: Date, skip?: readonly string[]): Promise<string[]>;
  /** Deletes one copy. Throws DemoCopyGone when it no longer exists, DemoCopyNotDue when the database clock does not yet consider it expired. */
  delete(id: string): Promise<void>;
}

export interface DemoCleanupDeps {
  store: DemoCopyStore;
  now: () => Date;
}

/**
 * AC-R13.2b: deletes Demo_Copies at or past their expiry (24 hours after creation). The job's own workspace is skipped so the
 * job row is not deleted under the running handler; the hourly job of any other workspace removes it. A lone expired copy
 * therefore survives until some other workspace runs the cleanup: schedule it from a non-demo workspace.
 * Already-deleted copies count as done, so the same list can be processed by several workspaces' jobs. One failing copy does
 * not stop the others and is skipped for the rest of the run, so a page of permanently failing ids cannot hide later ones
 * (the list is paged oldest first). The job then fails and retries what is left.
 */
export function demoCleanupHandler(deps: DemoCleanupDeps): Handler {
  return async (job) => {
    const failures: string[] = [];
    const skip = new Set<string>([job.workspaceId]);
    const at = deps.now();
    for (let pages = 0; pages < MAX_CLEANUP_PAGES; pages++) {
      const page = (await deps.store.listExpired(at, [...skip])).filter((id) => !skip.has(id));
      if (page.length === 0) break;
      for (const id of page) {
        skip.add(id); // deleted, gone or failed: not handled again in this run
        try {
          await deps.store.delete(id);
        } catch (e) {
          if (e instanceof DemoCopyGone || e instanceof DemoCopyNotDue) continue;
          failures.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
    failIfAny("demo cleanup", failures);
  };
}
