// Process heartbeats (CR1-R54.1, CR-O02): the Web, Worker and Scheduler each write a heartbeat every 30 seconds to
// process_heartbeats (migration 0034), and a process is up while its newest heartbeat is under 90 seconds old. The time comes
// from the injected Clock, never from Date.now(). /api/health and the operator console's Health tab use processStatus.
// The Postgres side is ./pg-store.ts.

export const PROCESSES = ["web", "worker", "scheduler"] as const;
export type ProcessName = (typeof PROCESSES)[number];
export type ProcessStatus = "up" | "down";

export const HEARTBEAT_INTERVAL_MS = 30_000;
/** A heartbeat this old or older means the process is down: three missed beats. */
export const HEARTBEAT_STALE_MS = 90_000;

/** What one beat writes. `startedAt` is the first beat of this instance; it never changes for the instance. */
export interface Heartbeat {
  process: ProcessName;
  instance: string;
  startedAt: Date;
  at: Date;
  commit: string;
}

export interface HeartbeatStore {
  /** Inserts the (process, instance) row or moves its `at` and `commit` forward. */
  beat(h: Heartbeat): Promise<void>;
  /** The newest heartbeat time of each process that has one. */
  newest(): Promise<Partial<Record<ProcessName, Date>>>;
}

/** The instance id rule of process_heartbeats.instance: a letter or digit, then letters, digits, `.`, `_`, `:` or `-`. */
export const INSTANCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** An instance id for one process start: the host name (the container id in Docker) and a random suffix. */
export function instanceId(hostname: string, random: string): string {
  const host = hostname.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 80) || "host";
  const id = `${host}:${random.replace(/[^A-Za-z0-9]/g, "").slice(0, 16)}`;
  if (!INSTANCE_ID.test(id)) throw new Error("the heartbeat instance id is not valid");
  return id;
}

/** `up` when the newest heartbeat is under 90 seconds old at `now`, else `down` (also with no heartbeat at all). */
export function processStatus(newest: Date | undefined, now: Date, staleMs: number = HEARTBEAT_STALE_MS): ProcessStatus {
  if (!newest) return "down";
  const age = now.getTime() - newest.getTime();
  // A heartbeat from slightly in the future (clock skew between hosts) still counts as fresh.
  return age < staleMs ? "up" : "down";
}

/** The status of each named process from the store's newest heartbeats. */
export async function readStatuses<P extends ProcessName>(store: Pick<HeartbeatStore, "newest">, processes: readonly P[], now: Date): Promise<Record<P, ProcessStatus>> {
  const newest = await store.newest();
  return Object.fromEntries(processes.map((p) => [p, processStatus(newest[p], now)])) as Record<P, ProcessStatus>;
}

export interface ThrottledBeatOptions {
  store: Pick<HeartbeatStore, "beat">;
  process: ProcessName;
  instance: string;
  commit: string;
  now: () => Date;
  /** Writes at most once per this many milliseconds, however often it is called. */
  minIntervalMs: number;
}

/**
 * A beat for a process that has no loop of its own: the Web process beats when /api/health is probed (Docker's
 * HEALTHCHECK every 30 seconds, the host metric every minute), at most once per `minIntervalMs`, so traffic to the public
 * route cannot turn into writes. The first call is the instance's start. A failed write is retried at the next interval.
 */
export function throttledBeat(o: ThrottledBeatOptions): () => Promise<void> {
  let startedAt: Date | undefined;
  let last = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<void> | undefined;
  return async () => {
    const at = o.now();
    startedAt ??= at;
    if (inFlight || at.getTime() - last < o.minIntervalMs) return;
    last = at.getTime();
    inFlight = beatOnce({ store: o.store, processes: [o.process], instance: o.instance, commit: o.commit }, startedAt, at);
    try {
      await inFlight;
    } finally {
      inFlight = undefined;
    }
  };
}

export interface HeartbeatLoopOptions {
  store: Pick<HeartbeatStore, "beat">;
  /** The processes this OS process runs: ["worker"] for src/main-worker.ts, ["scheduler"] for src/main-scheduler.ts. */
  processes: readonly ProcessName[];
  instance: string;
  commit: string;
  /** The Clock (systemNow in production). */
  now: () => Date;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  intervalMs?: number;
  /** A failed beat. The loop carries on; the next beat is a full upsert, so nothing is lost but freshness. */
  onError?: (e: unknown) => void;
}

/** Writes one beat for each process, all at the same time. A clock stepped back before `startedAt` beats at `startedAt`. */
export async function beatOnce(o: Pick<HeartbeatLoopOptions, "store" | "processes" | "instance" | "commit">, startedAt: Date, at: Date): Promise<void> {
  const when = at.getTime() < startedAt.getTime() ? startedAt : at;
  for (const process of o.processes) await o.store.beat({ process, instance: o.instance, startedAt, at: when, commit: o.commit });
}

/** Beats now and then every 30 seconds until the signal aborts. A failed beat is reported and the loop continues. */
export async function runHeartbeat(o: HeartbeatLoopOptions): Promise<void> {
  const startedAt = o.now();
  const intervalMs = o.intervalMs ?? HEARTBEAT_INTERVAL_MS;
  while (!o.signal.aborted) {
    try {
      await beatOnce(o, startedAt, o.now());
    } catch (e) {
      o.onError?.(e);
    }
    if (!o.signal.aborted) await o.sleep(intervalMs, o.signal);
  }
}
