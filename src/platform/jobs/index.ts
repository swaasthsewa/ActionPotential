// Job queue (AC-R33.4, AC-R14.5): idempotent enqueue, claim through the definer function, run inside the job's workspace.
// CR-02 W3-L2 (CR2-R36.2): each job has a priority, and claim_job hands out the most urgent due job first (migration 0045).
// CR-02 W3-L1 (CR2-R36.1, CR2-P9): a staged handler holds no transaction while it calls the AI or the network. It reads in one
// short transaction (scope.tx), does the slow work in steps (scope.step) whose results are kept on the job row, and writes in a
// second short transaction that runs at most once (scope.once). A retry reuses every finished step, so it neither calls the AI
// again nor writes twice. Budget reservations made inside a step commit at once, so a retry never rolls back tokens spent.
import { AsyncLocalStorage } from "node:async_hooks";
import { maskUrl } from "../log/index.ts";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";

export interface JobInput {
  workspaceId: string;
  queue: string;
  payload?: Record<string, unknown>;
  runAfter?: Date;
  /** 0 is the most urgent. Defaults to the queue's priority (priorityFor). */
  priority?: number;
}

/** Priority bands (migration 0045: 0 to 1000, lower first). */
export const PRIORITY = {
  /** A person is waiting on the screen: a captured card or a voice note. */
  interactive: 10,
  /** Bound to a time of day the owner chose: the morning brief. */
  timed: 40,
  /** Started by a person, finished in the background: an import. */
  background: 50,
  /** The default: scheduled work such as revival scoring and ledger checkpoints. */
  scheduled: 100,
  /** Housekeeping nobody waits for: purges and retention. */
  housekeeping: 200,
} as const;

/**
 * The priority of each queue that has one other than the default. The names are the queues' constants in their modules
 * (tests/unit/jobs-priority.test.ts checks they still exist); the platform layer does not import the modules.
 */
export const QUEUE_PRIORITY: Readonly<Record<string, number>> = {
  capture_process: PRIORITY.interactive,
  capture_voice: PRIORITY.interactive,
  morning_brief_check: PRIORITY.timed,
  morning_brief_send: PRIORITY.timed,
  pipeline_extract: PRIORITY.background,
  pipeline_resolve: PRIORITY.background,
  pipeline_basis: PRIORITY.background,
  card_photo_purge: PRIORITY.housekeeping,
  demo_cleanup: PRIORITY.housekeeping,
  retention_daily: PRIORITY.housekeeping,
};

/** The priority enqueue() stores for a queue when the caller gives none. */
export const priorityFor = (queue: string): number => QUEUE_PRIORITY[queue] ?? PRIORITY.scheduled;

const validPriority = (p: number): number => {
  if (!Number.isInteger(p) || p < 0 || p > 1000) throw new Error("job priority must be a whole number from 0 to 1000");
  return p;
};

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
  const priority = validPriority(job.priority ?? priorityFor(job.queue));
  const r = await client.query(
    "INSERT INTO jobs (workspace_id, queue, payload, idempotency_key, run_after, priority) VALUES ($1, $2, $3::jsonb, $4, COALESCE($5::timestamptz, now()), $6::smallint) " +
      "ON CONFLICT (workspace_id, queue, idempotency_key) DO NOTHING RETURNING id",
    [job.workspaceId, job.queue, JSON.stringify(job.payload ?? {}), idempotencyKey, job.runAfter ? job.runAfter.toISOString() : null, priority],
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

/** A handler that runs entirely inside one workspace transaction. Use it only for work with no AI or network call. */
export type Handler = (job: ClaimedJob, tx: TxClient) => Promise<void>;

/**
 * What a staged handler is given instead of a transaction (W3-L1). Nothing is open between calls.
 * - `tx` runs `fn` in one short workspace transaction (reads, or writes that are idempotent by themselves).
 * - `step` runs `fn` with no transaction open, for an AI or network call. Its result is stored on the job row, and a retry of
 *   the job returns the stored result instead of running `fn` again. `fn` may open its own short transactions (a budget
 *   reservation does). Results go through JSON, also on the first run, so the first run and a retry see the same value.
 * - `once` runs `fn` in one short workspace transaction together with the record that it ran, so its writes happen at most
 *   once for the job, however often the job is retried; a retry returns the stored result.
 * `step` and `once` throw when called inside `tx` or `once`: a step must never run inside a transaction.
 */
export interface JobScope {
  tx<T>(fn: (tx: TxClient) => Promise<T>): Promise<T>;
  step<T>(name: string, fn: () => Promise<T>): Promise<T>;
  once<T>(name: string, fn: (tx: TxClient) => Promise<T>): Promise<T>;
}

export interface StagedHandler {
  readonly staged: true;
  run(job: ClaimedJob, scope: JobScope): Promise<void>;
}

/** Either kind of handler, as RunDeps and the composition hold them. */
export type JobHandler = Handler | StagedHandler;

/** Wraps a staged handler (W3-L1): runJob gives it a JobScope and opens no transaction around it. */
export const staged = (run: StagedHandler["run"]): StagedHandler => ({ staged: true, run });

export const isStaged = (h: JobHandler): h is StagedHandler => typeof h === "object" && h !== null && (h as StagedHandler).staged === true;

/** Thrown when a staged job's step or once is called inside a transaction, or an AI call is made inside a job transaction. */
export class InsideJobTransaction extends Error {
  constructor(what: string) {
    super(`${what} ran inside a job's database transaction`);
    this.name = "InsideJobTransaction";
  }
}

/** Thrown when the job's lease was lost while a step was being recorded: another worker owns the job now. */
export class JobLeaseLost extends Error {
  constructor() {
    super("job lease lost while a step was recorded");
    this.name = "JobLeaseLost";
  }
}

// Marks the async call chain of every transaction runJob opens for a job: a whole classic handler, and each scope.tx and once.
const inJobTx = new AsyncLocalStorage<true>();

/**
 * True while the current call chain is inside a transaction runJob opened for a job. The AI Gateway's guard
 * (GatewayDeps.transactionOpen) reads it, so an AI call from a classic handler or from inside scope.tx is refused (CR2-P9).
 */
export const jobTransactionOpen = (): boolean => inJobTx.getStore() === true;

/** Throws InsideJobTransaction when called inside a job transaction. For ports that call a provider outside the Gateway. */
export function assertNoJobTransaction(what: string): void {
  if (jobTransactionOpen()) throw new InsideJobTransaction(what);
}

const STEP_NAME = /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,199}$/;
/** The largest stored step result, as JSON text. A step result is a model answer or a short status, never a file. */
export const MAX_STEP_CHARS = 256 * 1024;

const stepJson = (name: string, value: unknown): { json: string; value: unknown } => {
  const json = JSON.stringify({ v: value });
  if (json.length > MAX_STEP_CHARS) throw new Error(`step ${name} result is larger than ${MAX_STEP_CHARS} characters`);
  return { json, value: (JSON.parse(json) as { v?: unknown }).v };
};

const SAVE_STEP =
  "UPDATE jobs SET steps = coalesce(steps, '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb) " +
  "WHERE id = $1::uuid AND lease_token = $4::uuid AND status = 'running' RETURNING id";

function scopeFor(client: TxClient, job: ClaimedJob): JobScope {
  let stored: Record<string, { v?: unknown }> | null = null;
  const checkName = (name: string): void => {
    if (!STEP_NAME.test(name)) throw new Error("a step name is 1 to 200 letters, digits, _ : . or -");
  };
  const tx = <T>(fn: (tx: TxClient) => Promise<T>): Promise<T> => inJobTx.run(true, () => withWorkspace(client, job.workspaceId, fn));
  const load = async (): Promise<Record<string, { v?: unknown }>> => {
    if (stored) return stored;
    const row = rowsOf(
      await tx((t) => t.query("SELECT steps FROM jobs WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'running'", [job.id, job.leaseToken])),
    )[0];
    if (!row) throw new JobLeaseLost();
    const steps = row.steps;
    stored = steps && typeof steps === "object" && !Array.isArray(steps) ? (steps as Record<string, { v?: unknown }>) : {};
    return stored;
  };
  const save = async (t: TxClient, name: string, json: string): Promise<void> => {
    if (rowsOf(await t.query(SAVE_STEP, [job.id, name, json, job.leaseToken])).length === 0) throw new JobLeaseLost();
  };
  return {
    tx,
    async step<T>(name: string, fn: () => Promise<T>): Promise<T> {
      checkName(name);
      if (jobTransactionOpen()) throw new InsideJobTransaction(`step ${name}`);
      const steps = await load();
      if (Object.hasOwn(steps, name)) return steps[name].v as T;
      const out = stepJson(name, await fn());
      await tx((t) => save(t, name, out.json));
      steps[name] = { v: out.value };
      return out.value as T;
    },
    async once<T>(name: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
      checkName(name);
      if (jobTransactionOpen()) throw new InsideJobTransaction(`once ${name}`);
      const steps = await load();
      if (Object.hasOwn(steps, name)) return steps[name].v as T;
      const out = await tx(async (t) => {
        // The row lock orders this with another worker that took the job over; the stored marker is re-read under it.
        const row = rowsOf(
          await t.query("SELECT steps -> $2::text AS done FROM jobs WHERE id = $1::uuid AND lease_token = $3::uuid AND status = 'running' FOR UPDATE", [job.id, name, job.leaseToken]),
        )[0];
        if (!row) throw new JobLeaseLost();
        if (row.done && typeof row.done === "object") return { json: null, value: (row.done as { v?: unknown }).v };
        const result = stepJson(name, await fn(t));
        await save(t, name, result.json);
        return result;
      });
      steps[name] = { v: out.value };
      return out.value as T;
    },
  };
}

/**
 * A JobScope over one client, for unit tests and tools that call a handler directly: `tx` runs `fn` on that client (opening
 * nothing), and `step` and `once` keep their results in memory, keyed by name, so a second call returns the first result. It
 * makes no claim about transactions; runJob is the one that guarantees none is open around a step.
 */
export function inlineJobScope(client: TxClient, steps: Map<string, unknown> = new Map()): JobScope {
  const remember = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    if (steps.has(name)) return steps.get(name) as T;
    const value = stepJson(name, await fn()).value;
    steps.set(name, value);
    return value as T;
  };
  return {
    tx: (fn) => fn(client),
    step: (name, fn) => remember(name, fn),
    once: (name, fn) => remember(name, () => fn(client)),
  };
}

/** Calls either kind of handler on one client: a classic one with it as its transaction, a staged one with inlineJobScope. */
export function callHandler(handler: JobHandler | undefined, job: ClaimedJob, client: TxClient, steps?: Map<string, unknown>): Promise<void> {
  if (!handler) return Promise.reject(new Error(`no handler for queue ${job.queue}`));
  return isStaged(handler) ? handler.run(job, inlineJobScope(client, steps)) : handler(job, client);
}

export interface RunDeps {
  handlers: Record<string, JobHandler>;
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
 * Runs a claimed job inside its own workspace, then records the outcome. A classic handler runs inside one workspace
 * transaction; a staged handler gets a JobScope and no transaction (W3-L1). A throwing handler schedules a retry and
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
    if (isStaged(handler)) await handler.run(job, scopeFor(client, job));
    else await inJobTx.run(true, () => withWorkspace(client, job.workspaceId, (tx) => handler(job, tx)));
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
