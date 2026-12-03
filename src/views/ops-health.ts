// View-model for the operator console Health tab (CR-01 task 59.1; CR1-R54.1, CR-O02). Pure.
// Input: the process_heartbeats rows seen in the last 24 hours (src/ops/pg-store.ts heartbeats(), newest first), whether that
// read worked (the database status), the Web's own APP_COMMIT and the time from the Clock.
//   * Each process (Web, Worker, Scheduler) shows its newest heartbeat: up while it is under 90 seconds old (processStatus,
//     src/platform/heartbeat), its age in words, the instance and the commit.
//   * Uptime: each row is one run of one instance and spans [started_at, at]. The spans of a process are clipped to the last
//     24 hours, merged where they overlap (two instances at once during a deploy) and added up; a gap between runs is
//     downtime. A process that is up now counts as up from its newest heartbeat to now, the same 90-second rule the status
//     uses. A process with no row in the window reads "Not measured yet".
//   * The last deploy commit: APP_COMMIT of this Web process, and every commit the heartbeats report with the processes
//     that run it, newest first. More than one commit among running processes is called out.
import { HEARTBEAT_STALE_MS, PROCESSES, processStatus, type ProcessName, type ProcessStatus } from "../platform/heartbeat/index.ts";
import type { OpsHeartbeat } from "../ops/pg-store.ts";
import { agoWords, durationWords, utcDateTime } from "./ops-format.ts";

export const UPTIME_WINDOW_MS = 24 * 60 * 60 * 1000;

export const PROCESS_WORDS: Readonly<Record<ProcessName, string>> = { web: "Web", worker: "Worker", scheduler: "Scheduler" };

/** A span of time in milliseconds since the epoch, start before end. */
export type Interval = readonly [number, number];

/** The spans cut to [from, to]; spans wholly outside, empty or reversed are dropped. */
export function clipIntervals(spans: readonly Interval[], from: number, to: number): Interval[] {
  const out: Interval[] = [];
  for (const [a, b] of spans) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const s = Math.max(a, from);
    const e = Math.min(b, to);
    if (e > s) out.push([s, e]);
  }
  return out;
}

/** The spans sorted and merged: overlapping or touching spans become one. Empty or reversed spans are dropped. */
export function mergeIntervals(spans: readonly Interval[]): Interval[] {
  const sorted = spans.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: [number, number][] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** The total length of the spans after clipping to [from, to] and merging. */
export function coveredMs(spans: readonly Interval[], from: number, to: number): number {
  return mergeIntervals(clipIntervals(spans, from, to)).reduce((sum, [a, b]) => sum + (b - a), 0);
}

export interface Uptime {
  /** Null when the process has no heartbeat row in the window. */
  upMs: number | null;
  windowMs: number;
  /** The gaps inside the window, after the merge (time before the first run counts as one). */
  downSpans: number;
}

/**
 * The uptime of one process over [now - 24 h, now] from its heartbeat rows. The span of the newest row reaches `now` when
 * that row is under 90 seconds old (the process is up).
 */
export function uptimeOf(rows: readonly Pick<OpsHeartbeat, "startedAt" | "at">[], now: Date, windowMs: number = UPTIME_WINDOW_MS, staleMs: number = HEARTBEAT_STALE_MS): Uptime {
  const to = now.getTime();
  const from = to - windowMs;
  if (rows.length === 0) return { upMs: null, windowMs, downSpans: 0 };
  const newestAt = Math.max(...rows.map((r) => r.at.getTime()));
  const live = to - newestAt < staleMs;
  const spans: Interval[] = rows.map((r) => {
    const end = r.at.getTime();
    return [r.startedAt.getTime(), live && end === newestAt ? Math.max(end, to) : end];
  });
  const merged = mergeIntervals(clipIntervals(spans, from, to));
  const upMs = merged.reduce((sum, [a, b]) => sum + (b - a), 0);
  let downSpans = 0;
  let cursor = from;
  for (const [a, b] of merged) {
    if (a > cursor) downSpans += 1;
    cursor = b;
  }
  if (cursor < to) downSpans += 1;
  return { upMs, windowMs, downSpans };
}

/** "99.9%": the share rounded down to one decimal, so only a full window reads a full hundred. */
export function percentText(part: number, whole: number): string {
  if (!(whole > 0)) return "0%";
  const pct = Math.floor((Math.min(Math.max(part, 0), whole) / whole) * 1000) / 10;
  return `${pct.toFixed(1).replace(/\.0$/, "")}%`;
}

export const NOT_MEASURED = "Not measured yet";

export function uptimeWords(u: Uptime): { value: string; detail: string } {
  if (u.upMs === null) return { value: NOT_MEASURED, detail: "No heartbeat in the last 24 hours." };
  const down = u.windowMs - u.upMs;
  const detail =
    down <= 0
      ? "Up for the whole 24 hours."
      : `Up for ${durationWords(u.upMs / 1000)} of the last 24 hours; down for ${durationWords(down / 1000)} in ${u.downSpans === 1 ? "1 stretch" : `${u.downSpans} stretches`}.`;
  return { value: percentText(u.upMs, u.windowMs), detail };
}

export interface ProcessRowView {
  process: ProcessName;
  label: string;
  status: ProcessStatus;
  statusText: string;
  /** "12 seconds ago" or "No heartbeat in the last 24 hours". */
  age: string;
  atIso: string | null;
  at: string | null;
  instance: string;
  commit: string;
  /** When the newest instance started, in words. */
  running: string;
  uptime: string;
  uptimeDetail: string;
}

export interface CommitView {
  commit: string;
  /** "Web, Worker" */
  processes: string;
  lastSeen: string;
  lastSeenIso: string;
}

export interface HealthView {
  processes: ProcessRowView[];
  /** "All three processes are up." or which are down. */
  sentence: string;
  database: { up: boolean; text: string };
  appCommit: string;
  commits: CommitView[];
  commitsEmpty: string | null;
  /** Set when the running processes report more than one commit. */
  commitMismatch: string | null;
  checkedAt: string;
  checkedAtIso: string;
}

const listWords = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export const DATABASE_UP = "Up: the console read the heartbeats from the database just now.";
export const DATABASE_DOWN = "Not reachable: the console could not read from the database. The heartbeats below cannot be shown.";

/** `rows` null means the database read failed. */
export function healthView(rows: readonly OpsHeartbeat[] | null, appCommit: string, now: Date): HealthView {
  const all = rows ?? [];
  const processes = PROCESSES.map((p): ProcessRowView => {
    const mine = all.filter((r) => r.process === p).sort((a, b) => b.at.getTime() - a.at.getTime() || a.instance.localeCompare(b.instance));
    const newest = mine[0];
    const status = processStatus(newest?.at, now);
    const up = uptimeWords(uptimeOf(mine, now));
    return {
      process: p,
      label: PROCESS_WORDS[p],
      status,
      statusText: rows === null ? "Unknown" : status === "up" ? "Up" : "Down",
      age: newest ? agoWords(newest.at, now) : rows === null ? "Unknown" : "No heartbeat in the last 24 hours",
      atIso: newest ? newest.at.toISOString() : null,
      at: newest ? utcDateTime(newest.at) : null,
      instance: newest?.instance ?? "None",
      commit: newest?.commit ?? "None",
      running: newest ? `Since ${utcDateTime(newest.startedAt)}` : "Not running",
      uptime: rows === null ? "Unknown" : up.value,
      uptimeDetail: rows === null ? "The heartbeats could not be read." : up.detail,
    };
  });

  const down = processes.filter((p) => p.status === "down").map((p) => p.label);
  const sentence =
    rows === null
      ? "The process status is unknown because the database could not be read."
      : down.length === 0
        ? "The Web, Worker and Scheduler are all up."
        : down.length === processes.length
          ? "The Web, Worker and Scheduler are all down: none has sent a heartbeat in the last 90 seconds."
          : `${listWords(down)} ${down.length === 1 ? "is" : "are"} down: no heartbeat in the last 90 seconds.`;

  const byCommit = new Map<string, { processes: Set<ProcessName>; last: Date }>();
  for (const r of all) {
    const e = byCommit.get(r.commit) ?? { processes: new Set<ProcessName>(), last: r.at };
    e.processes.add(r.process);
    if (r.at.getTime() > e.last.getTime()) e.last = r.at;
    byCommit.set(r.commit, e);
  }
  const commits = [...byCommit.entries()]
    .sort((a, b) => b[1].last.getTime() - a[1].last.getTime() || a[0].localeCompare(b[0]))
    .map(([commit, e]) => ({
      commit,
      processes: listWords(PROCESSES.filter((p) => e.processes.has(p)).map((p) => PROCESS_WORDS[p])),
      lastSeen: utcDateTime(e.last),
      lastSeenIso: e.last.toISOString(),
    }));
  const liveCommits = new Set(processes.filter((p) => p.status === "up").map((p) => p.commit));
  return {
    processes,
    sentence,
    database: rows === null ? { up: false, text: DATABASE_DOWN } : { up: true, text: DATABASE_UP },
    appCommit,
    commits,
    commitsEmpty: commits.length === 0 ? (rows === null ? "The commits could not be read." : "No process has reported a commit in the last 24 hours.") : null,
    commitMismatch: liveCommits.size > 1 ? `The running processes report different commits (${[...liveCommits].sort().join(", ")}). A deploy may be part way through.` : null,
    checkedAt: utcDateTime(now),
    checkedAtIso: now.toISOString(),
  };
}
