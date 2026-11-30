// Shared helpers for the Postgres tests (files that skip unless AP_TEST_DATABASE_URL is set).
// Files run in parallel against one database in CI, so assertions look at rows a test created, never at whole tables.
// DATA LEFT BEHIND: append-only tables block deletes, so workspaces stay. Use a disposable database.
import { randomUUID } from "node:crypto";
import { withWorkspace, type TxClient } from "../../src/platform/tenancy/index.ts";
import { claim, type ClaimedJob } from "../../src/platform/jobs/index.ts";

export const DB_URL = process.env.AP_TEST_DATABASE_URL;
export const skip: string | false = DB_URL ? false : "AP_TEST_DATABASE_URL is not set; needs a real Postgres";

export type Row = Record<string, unknown>;
export interface Conn {
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  release(): void;
}
export interface Pool {
  connect(): Promise<Conn>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  end(): Promise<void>;
}

/** Opens a pool. With `role`, every connection runs `SET ROLE` first, so forced RLS applies even to a superuser URL. */
export async function openPool(role?: string, max = 6): Promise<Pool> {
  const pg = (await import("pg" as string)) as { default: { Pool: new (o: { connectionString: string; max: number; options?: string }) => Pool } };
  return new pg.default.Pool({ connectionString: DB_URL!, max, ...(role ? { options: `-c role=${role}` } : {}) });
}

/** Runs fn in one transaction as `role` (SET LOCAL ROLE), with app.workspace_id set when a workspace is given. */
export async function asRole<T>(pool: Pool, role: string, workspaceId: string | null, fn: (q: Conn["query"]) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`SET LOCAL ROLE ${role}`);
    if (workspaceId) await c.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
    const out = await fn(c.query.bind(c));
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export const newWorkspace = async (pool: Pool, name = "pg-test"): Promise<string> => {
  const id = randomUUID();
  await asRole(pool, "ap_app", id, (q) => q("INSERT INTO workspaces (id, name, signing_key_id) VALUES ($1::uuid, $2, 'k1')", [id, name]));
  return id;
};

/** True when the error carries the given SQLSTATE. */
export const hasCode = (code: string) => (e: unknown): boolean => (e as { code?: string }).code === code;

/**
 * Claims until `isMine` accepts a job, or returns null when the queue runs dry or `maxClaims` is spent.
 * claim_job is global and the Postgres test files run in parallel, so it can hand out another file's job. Those jobs are held
 * while this loop runs (a held job is `running`, so the next claim skips it) and put back afterwards: status queued,
 * locked_until cleared, attempts minus 1. Putting each one back at once would make the next claim return the same job again.
 */
export async function claimMine(client: TxClient, isMine: (job: ClaimedJob) => boolean, opts?: { leaseSeconds?: number; maxClaims?: number }): Promise<ClaimedJob | null> {
  const foreign: ClaimedJob[] = [];
  try {
    for (let i = 0; i < (opts?.maxClaims ?? 500); i++) {
      const job = await claim(client, opts?.leaseSeconds === undefined ? undefined : { leaseSeconds: opts.leaseSeconds });
      if (!job) return null;
      if (isMine(job)) return job;
      foreign.push(job);
    }
    return null;
  } finally {
    for (const j of foreign) {
      await withWorkspace(client, j.workspaceId, (tx) =>
        tx.query("UPDATE jobs SET status = 'queued', locked_until = NULL, attempts = greatest(attempts - 1, 0) WHERE id = $1::uuid AND lease_token = $2::uuid AND status = 'running'", [j.id, j.leaseToken]),
      );
    }
  }
}

/** claimMine, retried with a short sleep while another file holds the job. Throws if the job never arrives. */
export async function claimMineEventually(client: TxClient, isMine: (job: ClaimedJob) => boolean, opts?: { leaseSeconds?: number }): Promise<ClaimedJob> {
  for (let i = 0; i < 40; i++) {
    const job = await claimMine(client, isMine, opts);
    if (job) return job;
    await new Promise((r) => setTimeout(r, 50 + Math.floor(Math.random() * 100)));
  }
  throw new Error("the job under test was never claimed");
}
