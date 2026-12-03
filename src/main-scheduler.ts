// Scheduler process entry (CR-02 W3-L2; CR2-R36.2, CR1-R50.7 CR-D07; AC-R32.3): `node --experimental-strip-types src/main-scheduler.ts`,
// the `scheduler` target of the Dockerfile. It only enqueues: every minute it ticks each schedule for each workspace (the
// idempotency keys make a repeated tick enqueue nothing), every hour it purges expired sessions, and it beats as `scheduler`.
// It claims no job and runs no handler, so it needs no AI, speech or storage configuration; the Worker (src/main-worker.ts,
// the `worker` target) runs the jobs. Before CR-02 both targets ran src/main-worker.ts, so both containers claimed jobs.
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { createPgClient } from "./pg-client.ts";
import { createPgTx } from "./platform/tenancy/pg-tx.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import { loadConfig, type Config } from "./platform/config/index.ts";
import { createLogger } from "./platform/log/index.ts";
import { systemNow } from "./platform/clock/index.ts";
import { isMain } from "./platform/entry/index.ts";
import { instanceId, runHeartbeat, type HeartbeatStore } from "./platform/heartbeat/index.ts";
import { createPgHeartbeatStore } from "./platform/heartbeat/pg-store.ts";
import { abortableSleep, abortOnSignals } from "./worker.ts";
import { runScheduler, type Schedule } from "./scheduler.ts";
import { morningBriefCheck, schedulerJobSchedules } from "./modules/scheduler-jobs/index.ts";
import { createPgWorkspaceLister } from "./modules/scheduler-jobs/pg-store.ts";
import { dailyRetention } from "./platform/jobs/retention.ts";

const HOUR_MS = 3_600_000;

/** Every schedule the Scheduler ticks: the scheduler jobs, the morning brief check and the daily retention job (W3-L8). */
export const SCHEDULES: readonly Schedule[] = [...schedulerJobSchedules, morningBriefCheck, dailyRetention];

export interface SchedulerProcessOptions {
  /** Autocommitting pool for the listing and the session purge, with `scoped` for one transaction per workspace tick. */
  client: TxClient;
  schedules?: readonly Schedule[];
  listWorkspaceIds: () => Promise<string[]>;
  now: () => Date;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /** The tick interval; the Scheduler's default (60 seconds) when absent. */
  intervalMs?: number;
  /** Runs purge_expired_sessions() (migration 0012) on this interval. Omit to skip. */
  purgeSessionsEveryMs?: number;
  /** Writes the `scheduler` heartbeat (CR1-R54.1). Omit to skip. */
  heartbeat?: { store: Pick<HeartbeatStore, "beat">; instance: string; commit: string; intervalMs?: number };
  onError: (what: "scheduler" | "purge" | "heartbeat", e: unknown, workspaceId?: string) => void;
}

/** Calls `fn` now and then every `everyMs` until the signal aborts. A failure is reported and the loop continues. */
async function every(fn: () => Promise<unknown>, everyMs: number, o: Pick<SchedulerProcessOptions, "sleep" | "signal" | "onError">): Promise<void> {
  while (!o.signal.aborted) {
    try {
      await fn();
    } catch (e) {
      o.onError("purge", e);
    }
    if (!o.signal.aborted) await o.sleep(everyMs, o.signal);
  }
}

/** Runs the tick loop, the optional session purge and the optional heartbeat until `signal` aborts. Each loop keeps its own errors. */
export async function runSchedulerProcess(o: SchedulerProcessOptions): Promise<void> {
  const loops: Promise<void>[] = [
    runScheduler({
      client: o.client,
      schedules: [...(o.schedules ?? SCHEDULES)],
      listWorkspaceIds: o.listWorkspaceIds,
      now: o.now,
      intervalMs: o.intervalMs,
      sleep: o.sleep,
      signal: o.signal,
      onLoopError: (e, id) => o.onError("scheduler", e, id),
    }),
  ];
  if (o.purgeSessionsEveryMs) loops.push(every(() => o.client.query("SELECT purge_expired_sessions()"), o.purgeSessionsEveryMs, o));
  const hb = o.heartbeat;
  if (hb) {
    loops.push(
      runHeartbeat({
        store: hb.store,
        processes: ["scheduler"],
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

export async function main(config: Config = loadConfig()): Promise<void> {
  const log = createLogger((line) => console.log(line));
  // A small pool: one tick transaction at a time, the listing, the purge and the heartbeat.
  const pg = await createPgClient(config, { max: 3, onError: (e) => log.log("error", "pool error", { error: e instanceof Error ? e.message : String(e) }) });
  const tx = createPgTx(pg.pool);
  const client: TxClient = { query: (sql, params) => pg.client.query(sql, params), scoped: tx.client.scoped };
  const controller = new AbortController();
  const detach = abortOnSignals(controller, process);
  try {
    log.log("info", "scheduler started", { schedules: SCHEDULES.length });
    await runSchedulerProcess({
      client,
      listWorkspaceIds: createPgWorkspaceLister(pg.client),
      now: systemNow,
      sleep: abortableSleep,
      signal: controller.signal,
      purgeSessionsEveryMs: HOUR_MS,
      heartbeat: { store: createPgHeartbeatStore(pg.client), instance: instanceId(hostname(), randomUUID()), commit: config.get("APP_COMMIT") },
      onError: (what, e, workspaceId) => log.log("error", `${what} error`, { workspaceId, error: e instanceof Error ? e.message : String(e) }),
    });
  } finally {
    detach();
    await pg.close();
  }
}

if (isMain(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
