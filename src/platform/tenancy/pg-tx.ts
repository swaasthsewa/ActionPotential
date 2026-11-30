// Postgres TxRunner (AC-R12.4a, AC-R25.1). UNVERIFIED: written without a database.
// One connection and one transaction per call chain, bound with AsyncLocalStorage. Stores built on `client` join the
// ambient transaction when called inside `runner.run`, and open their own short transaction otherwise (withWorkspace
// delegates to `client.scoped`). A throw inside `run` rolls back every write made through the stores it called.
import { AsyncLocalStorage } from "node:async_hooks";
import { withWorkspace, type TxClient, type TxRunner } from "./index.ts";

export interface PgConnection {
  query(sql: string, params?: unknown[]): Promise<unknown>;
  release(err?: unknown): void;
}

/** Structural shape of a `pg.Pool`. */
export interface PgPool {
  connect(): Promise<PgConnection>;
}

export interface PgTx {
  runner: TxRunner;
  /** Hand this to the pg stores. */
  client: TxClient;
}

interface Ambient {
  conn: PgConnection;
  workspaceId: string;
}

export function createPgTx(pool: PgPool): PgTx {
  const als = new AsyncLocalStorage<Ambient>();

  const run = async <T>(workspaceId: string, fn: () => Promise<T>): Promise<T> => {
    const ambient = als.getStore();
    if (ambient) {
      if (ambient.workspaceId !== workspaceId) throw new Error("a transaction cannot span two workspaces");
      return fn();
    }
    const conn = await pool.connect();
    let failure: unknown;
    try {
      // The connection has no `scoped`, so withWorkspace issues BEGIN, set_config, COMMIT or ROLLBACK on it directly.
      return await withWorkspace(conn, workspaceId, () => als.run({ conn, workspaceId }, fn));
    } catch (e) {
      failure = e;
      throw e;
    } finally {
      conn.release(failure);
    }
  };

  const client: TxClient = {
    query(sql, params) {
      const ambient = als.getStore();
      if (!ambient) return Promise.reject(new Error("no transaction: run this inside a workspace scope"));
      return ambient.conn.query(sql, params);
    },
    scoped: (workspaceId, fn) => run(workspaceId, () => fn(client)),
  };

  return { runner: { run }, client };
}
