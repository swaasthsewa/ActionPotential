// Job queue (AC-R33.4, AC-R14.5): idempotent enqueue, claim through the definer function, run inside the job's workspace.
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

/** Claims one due job through claim_job() (SECURITY DEFINER). Returns null when nothing is due. */
export async function claim(client: TxClient): Promise<ClaimedJob | null> {
  const row = rowsOf(await client.query("SELECT * FROM claim_job()"))[0];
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
}

export type RunResult = "done" | "retry" | "failed";

/** Runs a claimed job inside its own workspace, then records the outcome. A throwing handler schedules a retry. */
export async function runJob(client: TxClient, job: ClaimedJob, deps: RunDeps): Promise<RunResult> {
  const handler = deps.handlers[job.queue];
  const max = deps.maxAttempts ?? 5;
  try {
    if (!handler) throw new Error(`no handler for queue ${job.queue}`);
    await withWorkspace(client, job.workspaceId, (tx) => handler(job, tx));
  } catch {
    if (job.attempts >= max) {
      await withWorkspace(client, job.workspaceId, (tx) =>
        tx.query("UPDATE jobs SET status = 'failed' WHERE id = $1", [job.id]),
      );
      return "failed";
    }
    const runAfter = new Date(deps.now().getTime() + backoffMs(job.attempts, deps.backoff));
    await withWorkspace(client, job.workspaceId, (tx) =>
      tx.query("UPDATE jobs SET status = 'queued', run_after = $2::timestamptz WHERE id = $1", [job.id, runAfter.toISOString()]),
    );
    return "retry";
  }
  await withWorkspace(client, job.workspaceId, (tx) => tx.query("UPDATE jobs SET status = 'done' WHERE id = $1", [job.id]));
  return "done";
}
