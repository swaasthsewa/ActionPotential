// View-model for the operator console Jobs tab (CR-01 task 59.1; CR1-R54.2). Pure. Input: ops_job_stats() through
// src/ops/pg-store.ts: per job kind (queue) and state, the count, the age of the oldest row and, for failed jobs, the failures
// of the last 24 hours by error code. Only the error code is ever shown: the function never returns last_error, and a code
// that does not match the jobs.error_code rule (letters, digits, underscores) is shown as "other" rather than as text.
import type { OpsJobStat } from "../ops/pg-store.ts";
import { countText, durationWords } from "./ops-format.ts";

export const JOB_STATES = ["queued", "running", "done", "failed"] as const;
export const STATE_WORDS: Readonly<Record<OpsJobStat["state"], string>> = { queued: "Pending", running: "Running", done: "Done", failed: "Failed" };

const ERROR_CODE = /^[A-Za-z0-9_]{1,64}$/;
export const OTHER_CODE = "other";

export interface JobKindRow {
  kind: string;
  counts: Record<OpsJobStat["state"], string>;
  /** The age of this kind's oldest pending job, or "None pending". */
  oldestPending: string;
}

export interface FailureRow {
  kind: string;
  code: string;
  count: string;
}

export interface JobsView {
  kinds: JobKindRow[];
  kindsEmpty: string | null;
  totals: Record<OpsJobStat["state"], string>;
  /** "4 minutes (queue import_whatsapp)" or "No job is waiting". */
  oldestPending: string;
  oldestPendingKind: string | null;
  failures: FailureRow[];
  failuresTotal: string;
  failuresEmpty: string | null;
}

export const KINDS_EMPTY = "No jobs are recorded yet.";
export const FAILURES_EMPTY = "No job failed in the last 24 hours.";
export const NO_PENDING = "No job is waiting";

export function jobsView(stats: readonly OpsJobStat[]): JobsView {
  const byKind = new Map<string, Map<OpsJobStat["state"], OpsJobStat>>();
  for (const s of stats) {
    const m = byKind.get(s.kind) ?? new Map<OpsJobStat["state"], OpsJobStat>();
    m.set(s.state, s);
    byKind.set(s.kind, m);
  }
  const total: Record<OpsJobStat["state"], number> = { queued: 0, running: 0, done: 0, failed: 0 };
  let oldest: { kind: string; seconds: number } | null = null;
  const kinds: JobKindRow[] = [];
  for (const kind of [...byKind.keys()].sort()) {
    const m = byKind.get(kind) ?? new Map<OpsJobStat["state"], OpsJobStat>();
    const counts: Record<OpsJobStat["state"], string> = { queued: "0", running: "0", done: "0", failed: "0" };
    for (const st of JOB_STATES) {
      const n = m.get(st)?.count ?? 0;
      total[st] += n;
      counts[st] = countText(n);
    }
    const pending = m.get("queued");
    const has = pending !== undefined && pending.count > 0;
    if (has && (oldest === null || pending.oldestAgeSeconds > oldest.seconds)) oldest = { kind, seconds: pending.oldestAgeSeconds };
    kinds.push({ kind, counts, oldestPending: has ? durationWords(pending.oldestAgeSeconds) : "None pending" });
  }

  const failureCounts = new Map<string, number>();
  for (const s of stats) {
    if (s.state !== "failed") continue;
    for (const [code, n] of Object.entries(s.failures24h)) {
      if (!(n > 0)) continue;
      const key = `${s.kind}\u0000${ERROR_CODE.test(code) ? code : OTHER_CODE}`;
      failureCounts.set(key, (failureCounts.get(key) ?? 0) + n);
    }
  }
  let failuresTotal = 0;
  const failures = [...failureCounts.entries()]
    .map(([key, n]) => {
      const [kind, code] = key.split("\u0000");
      failuresTotal += n;
      return { kind: kind ?? "", code: code ?? OTHER_CODE, n };
    })
    .sort((a, b) => b.n - a.n || a.kind.localeCompare(b.kind) || a.code.localeCompare(b.code))
    .map((f) => ({ kind: f.kind, code: f.code, count: countText(f.n) }));

  const o: { kind: string; seconds: number } | null = oldest;
  return {
    kinds,
    kindsEmpty: kinds.length === 0 ? KINDS_EMPTY : null,
    totals: { queued: countText(total.queued), running: countText(total.running), done: countText(total.done), failed: countText(total.failed) },
    oldestPending: o ? durationWords(o.seconds) : NO_PENDING,
    oldestPendingKind: o ? o.kind : null,
    failures,
    failuresTotal: countText(failuresTotal),
    failuresEmpty: failures.length === 0 ? FAILURES_EMPTY : null,
  };
}
