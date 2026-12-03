// Postgres pool factory for the Worker, Scheduler and Web processes. UNVERIFIED: written without `pg` installed or a database.
// `pg` is imported lazily, so importing this module never needs the package; tests pass a fake loader.
import type { Config } from "./platform/config/index.ts";
import type { PgPool } from "./platform/tenancy/pg-tx.ts";

/** Structural shape of the parts of `pg.Pool` used here. */
export interface PgPoolLike extends PgPool {
  query(sql: string, params?: unknown[]): Promise<unknown>;
  end(): Promise<void>;
  on?(event: "error", listener: (err: unknown) => void): unknown;
}

export interface PgModuleLike {
  Pool: new (options: { connectionString: string; max?: number; connectionTimeoutMillis?: number; idleTimeoutMillis?: number }) => PgPoolLike;
}

export interface PgClientOptions {
  /** Defaults to a dynamic import of `pg`. */
  load?: () => Promise<PgModuleLike>;
  max?: number;
  /**
   * Which connection string to use. "AUTH_DATABASE_URL" is the ap_web_login pool and "OPS_DATABASE_URL" the operator console's
   * ap_ops pool (src/ops/ops-db.ts); there is no fallback to DATABASE_URL.
   */
  urlKey?: "DATABASE_URL" | "AUTH_DATABASE_URL" | "OPS_DATABASE_URL";
  onError?: (err: unknown) => void;
}

export interface PgClient {
  /** Autocommitting client: each `query` is its own statement and transaction. Use it for createPgDemoCopyStore, claim and health pings. */
  client: { query(sql: string, params?: unknown[]): Promise<unknown> };
  /** For createPgTx, which holds one connection per workspace transaction. */
  pool: PgPool;
  close(): Promise<void>;
}

async function loadPg(): Promise<PgModuleLike> {
  const m = (await import("pg")) as unknown as { default?: PgModuleLike } & Partial<PgModuleLike>;
  return (m.Pool ? (m as PgModuleLike) : (m.default as PgModuleLike));
}

/** Builds one pool from DATABASE_URL. The pool is created on first use of this function, not at import time. */
export async function createPgClient(config: Config, opts: PgClientOptions = {}): Promise<PgClient> {
  const mod = await (opts.load ?? loadPg)();
  const connectionString = config.get(opts.urlKey ?? "DATABASE_URL");
  if (!connectionString) throw new Error(`${opts.urlKey ?? "DATABASE_URL"} is not set`);
  const pool = new mod.Pool({ connectionString, max: opts.max ?? 10, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000 });
  // An idle client erroring would otherwise be an unhandled 'error' event and crash the process.
  pool.on?.("error", (e) => opts.onError?.(e));
  return {
    client: { query: (sql, params) => pool.query(sql, params) },
    pool,
    close: () => pool.end(),
  };
}
