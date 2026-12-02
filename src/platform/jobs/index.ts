// Job queue (AC-R33.4, AC-R14.5): idempotent enqueue, claim through the definer function, run inside the job's workspace.
import { maskUrl } from "../log/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";

export interface JobInput {
  workspaceId: string;
  queue: string;
  payload?: Record<string, unknown>;
  runAfter?: Date;
}

export interface ClaimedJob {
  id: string;
  workspaceId: string;
  queue: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  attempts: number;
  /** Proves ownership of the current lease; settling or renewing with a stale token changes nothing. */
  leaseToken: string;
}

export interface SqlClient {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] } | unknown>;
}

const rowsOf = (r: unknown): Record<string, unknown>[] =>
  r && typeof r === "object" && Array.isArray((r as { rows?: unknown }).rows) ? (r as { rows: Record<string, unknown>[] }).rows : [];

/** Enqueues once per (workspace, queue, idempotency key). Returns true when a row was inserted. Run inside withWorkspace. */
export async function enqueue(client: TxClient, job: JobInput, idempotencyKey: string): Promise<boolean> {
  const r = await client.query(
    "INSERT INTO jobs (workspace_id, queue, payload, idempotency_key, run_after) VALUES ($1, $2, $3::jsonb, $4, COALESCE($5::timestamptz, now())) " +
      "ON CONFLICT (workspace_id, queue, idempotency_key) DO NOTHING RETURNING id",
    [job.workspaceId, job.queue, JSON.stringify(job.payload ?? {}), idempotencyKey, job.runAfter ? job.runAfter.toISOString() : null],
  );
  return rowsOf(r).length > 0;
}

/** Attempt ceiling shared by claim_job() (crash loops) and runJob (throwing handlers). */
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_LEASE_SECONDS = 300;

export interface ClaimOptions {
  maxAttempts?: number;
  leaseSeconds?: number;
}

/** Claims one due job through claim_job() (SECURITY DEFINER). Returns null when nothing is due. */
export async function claim(client: TxClient, opts: ClaimOptions = {}): Promise<ClaimedJob | null> {
  const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const leaseSeconds = opts.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
  const row = rowsOf(await client.query("SELECT * FROM claim_job($1::integer, $2::integer)", [maxAttempts, leaseSeconds]))[0];
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    queue: String(row.queue),
    payload: (row.payload as Record<string, unknown>) ?? {},
    idempotencyKey: String(row.idempotency_key),
    attempts: Number(row.attempts),
    leaseToken: String(row.lease_token),
  };
}

/**
 * Extends the job's lease by `seconds` from now. Returns false when the lease was lost (another worker re-claimed the job).
 * Call it from a separate pooled client: the handler's transaction connection is busy while the handler runs.
 */
export async function renewLease(client: SqlClient, job: ClaimedJob, seconds: number = DEFAULT_LEASE_SECONDS): Promise<boolean> {
  const row = rowsOf(await client.query("SELECT renew_job_lease($1::uuid, $2::uuid, $3::integer) AS renewed", [job.id, job.leaseToken, seconds]))[0];
  return row?.renewed === true;
}

export interface BackoffOptions {
  baseMs?: number;
  capMs?: number;
  /** Returns a value in [0, 1). Injected so tests are deterministic. */
  random?: () => number;
}

/** Exponential backoff with a cap and up to 20 percent added jitter. attempt starts at 1. */
export function backoffMs(attempt: number, opts: BackoffOptions = {}): number {
  const base = opts.baseMs ?? 1000;
  const cap = opts.capMs ?? 15 * 60_000;
  const rnd = opts.random ?? (() => 0);
  const exp = Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
  return Math.min(cap, Math.round(exp * (1 + 0.2 * rnd())));
}

/** Timer port so tests drive renewal with a fake clock. `every` returns a function that stops the timer. */
export interface Scheduler {
  every(ms: number, fn: () => void): () => void;
}

export const systemScheduler: Scheduler = {
  every(ms, fn) {
    const t = setInterval(fn, ms);
    t.unref?.();
    return () => clearInterval(t);
  },
};

export type Handler = (job: ClaimedJob, tx: TxClient) => Promise<void>;

export interface RunDeps {
  handlers: Record<string, Handler>;
  /** Single attempt ceiling: drain passes it to claim() and runJob uses it for retry versus failed. */
  maxAttempts?: number;
  leaseSeconds?: number;
  now: () => Date;
  /**
   * Lease renewal while a handler runs. Enabled when both are set. `renewClient` must be a separate pooled client, not the
   * handler's transaction connection. Renews every `leaseSeconds / 3` seconds (see renewEveryMs) and stops when the handler
   * finishes or a renewal reports the lease lost.
   */
  scheduler?: Scheduler;
  renewClient?: SqlClient;
  renewEveryMs?: number;
  backoff?: BackoffOptions;
  /** Called with the handler error, or with a bookkeeping error. Wire it to the structured logger. */
  onError?: (job: ClaimedJob, error: unknown) => void;
}

/** "unsettled": the outcome could not be recorded (error, or lease lost to another worker); the row is left as is. */
export type RunResult = "done" | "retry" | "failed" | "unsettled";

const MAX_ERROR_CHARS = 500;

/** Stored failure reason: message only (no stack), URL query strings masked, truncated. */
export function describeError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  // Best effort: handler messages can quote customer text, so mask emails and long digit runs (phones, ids).
  const masked = maskUrl(msg).replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[masked]").replace(/\d[\d\s-]{4,}\d/g, "[masked]");
  return masked.slice(0, MAX_ERROR_CHARS);
}

/**
 * A short code for a failure, stored in jobs.error_code for the operator console's Jobs tab (CR1-R54.2), which shows codes
 * and never message text. A SQLSTATE becomes `pg_<code>`, a Node error code (ECONNRESET, ERR_...) is kept in lower case, a
 * named error class (TypeError, DemoCopyNotDue) gives its name, and anything else is `error`. The column's check allows
 * letters, digits and underscores only (migration 0035).
 */
export function errorCode(e: unknown): string {
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  if (typeof code === "string" && /^(?=.*\d)[0-9A-Z]{5}$/.test(code)) return `pg_${code.toLowerCase()}`;
  if (typeof code === "string" && /^[A-Z][A-Z0-9_]{1,62}$/.test(code)) return code.toLowerCase();
  const name = e instanceof Error ? e.name : "";
  return name !== "Error" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "error";
}

/** Starts the renewal timer if configured. The returned function stops it and waits for a renewal still in flight. */
function startRenewal(job: ClaimedJob, deps: RunDeps): () => Promise<void> {
  const { scheduler, renewClient } = deps;
  if (!scheduler || !renewClient) return async () => {};
  const seconds = deps.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let stop = (): void => {};
  const tickOnce = (): void => {
    if (stopped || inFlight) return;
    inFlight = renewLease(renewClient, job, seconds)
      .then((renewed) => {
        if (!renewed) {
          stopped = true;
          stop();
          deps.onError?.(job, new Error("job lease lost while the handler was running"));
        }
      })
      .catch((e) => deps.onError?.(job, e))
      .finally(() => {
        inFlight = null;
      });
  };
  stop = scheduler.every(deps.renewEveryMs ?? Math.max(1, Math.floor((seconds * 1000) / 3)), tickOnce);
  return async () => {
    stopped = true;
    stop();
    await inFlight;
  };
}

/**
 * Runs a claimed job inside its own workspace, then records the outcome. A throwing handler schedules a retry and
 * stores the reason in last_error. If the bookkeeping itself throws, the error is reported and the job stays
 * `running` until its lease expires, when claim_job() hands it out again, and the result is "unsettled".
 */
export async function runJob(client: TxClient, job: ClaimedJob, deps: RunDeps): Promise<RunResult> {
  const handler = deps.handlers[job.queue];
  const max = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  // Every outcome UPDATE is guarded by the lease token. Zero rows means the lease was lost, so the new owner's state stands.
  const book = async (sql: string, params: unknown[]): Promise<boolean> =>
    rowsOf(await withWorkspace(client, job.workspaceId, (tx) => tx.query(sql, [...params, job.leaseToken]))).length > 0;
  const lost = () => {
    deps.onError?.(job, new Error("job lease lost before the outcome was recorded"));
    return "unsettled" as const;
  };
  let failure: unknown;
  const stopRenewing = startRenewal(job, deps);
  try {
    if (!handler) throw new Error(`no handler for queue ${job.queue}`);
    await withWorkspace(client, job.workspaceId, (tx) => handler(job, tx));
  } catch (e) {
    failure = e ?? new Error("job failed");
    deps.onError?.(job, failure);
  } finally {
    await stopRenewing();
  }
  try {
    if (failure === undefined) {
      if (!(await book("UPDATE jobs SET status = 'done', last_error = NULL, error_code = NULL WHERE id = $1 AND lease_token = $2 RETURNING id", [job.id]))) return lost();
      return "done";
    }
    const reason = describeError(failure);
    const code = errorCode(failure);
    if (job.attempts >= max) {
      if (!(await book("UPDATE jobs SET status = 'failed', last_error = $2, error_code = $3 WHERE id = $1 AND lease_token = $4 RETURNING id", [job.id, reason, code]))) return lost();
      return "failed";
    }
    const runAfter = new Date(deps.now().getTime() + backoffMs(job.attempts, deps.backoff));
    const sql = "UPDATE jobs SET status = 'queued', run_after = $2::timestamptz, last_error = $3, error_code = $4 WHERE id = $1 AND lease_token = $5 RETURNING id";
    if (!(await book(sql, [job.id, runAfter.toISOString(), reason, code]))) return lost();
    return "retry";
  } catch (e) {
    deps.onError?.(job, e);
    return "unsettled";
  }
}
