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

/** Claims one due job through claim_job() (SECURITY DEFINER). Returns null when nothing is due. */
export async function claim(client: TxClient, maxAttempts: number = DEFAULT_MAX_ATTEMPTS): Promise<ClaimedJob | null> {
  const row = rowsOf(await client.query("SELECT * FROM claim_job($1::integer)", [maxAttempts]))[0];
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    queue: String(row.queue),
    payload: (row.payload as Record<string, unknown>) ?? {},
    idempotencyKey: String(row.idempotency_key),
    attempts: Number(row.attempts),
  };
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

export type Handler = (job: ClaimedJob, tx: TxClient) => Promise<void>;

export interface RunDeps {
  handlers: Record<string, Handler>;
  maxAttempts?: number;
  now: () => Date;
  backoff?: BackoffOptions;
  /** Called with the handler error, or with a bookkeeping error. Wire it to the structured logger. */
  onError?: (job: ClaimedJob, error: unknown) => void;
}

/** "unsettled": the outcome could not be recorded, the row is still `running` and returns when its lease expires. */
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
 * Runs a claimed job inside its own workspace, then records the outcome. A throwing handler schedules a retry and
 * stores the reason in last_error. If the bookkeeping itself throws, the error is reported and the job stays
 * `running` until its lease expires, when claim_job() hands it out again, and the result is "unsettled".
 */
export async function runJob(client: TxClient, job: ClaimedJob, deps: RunDeps): Promise<RunResult> {
  const handler = deps.handlers[job.queue];
  const max = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const book = (sql: string, params: unknown[]) => withWorkspace(client, job.workspaceId, (tx) => tx.query(sql, params));
  let failure: unknown;
  try {
    if (!handler) throw new Error(`no handler for queue ${job.queue}`);
    await withWorkspace(client, job.workspaceId, (tx) => handler(job, tx));
  } catch (e) {
    failure = e ?? new Error("job failed");
    deps.onError?.(job, failure);
  }
  try {
    if (failure === undefined) {
      await book("UPDATE jobs SET status = 'done', last_error = NULL WHERE id = $1", [job.id]);
      return "done";
    }
    const reason = describeError(failure);
    if (job.attempts >= max) {
      await book("UPDATE jobs SET status = 'failed', last_error = $2 WHERE id = $1", [job.id, reason]);
      return "failed";
    }
    const runAfter = new Date(deps.now().getTime() + backoffMs(job.attempts, deps.backoff));
    await book("UPDATE jobs SET status = 'queued', run_after = $2::timestamptz, last_error = $3 WHERE id = $1", [job.id, runAfter.toISOString(), reason]);
    return "retry";
  } catch (e) {
    deps.onError?.(job, e);
    return "unsettled";
  }
}
