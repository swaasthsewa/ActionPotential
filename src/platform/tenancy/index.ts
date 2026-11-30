// Tenancy (AC-R25.1, AC-R25.3): one transaction per request or job with app.workspace_id set.
export interface TxClient {
  query(sql: string, params?: unknown[]): Promise<unknown>;
  /** Optional: a client that owns its connections (see pg-tx.ts) runs the workspace scope itself, or joins the ambient transaction. */
  scoped?<T>(workspaceId: string, fn: (tx: TxClient) => Promise<T>): Promise<T>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withWorkspace<T>(client: TxClient, workspaceId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
  if (!UUID.test(workspaceId)) throw new Error("workspace id must be a UUID");
  if (client.scoped) return client.scoped(workspaceId, fn);
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

/**
 * Runs `fn` as one transaction for the workspace: if it throws, every write made through the stores it uses is rolled back.
 * Stores called inside `fn` join the ambient transaction (the Postgres adapter binds it per call chain).
 */
export interface TxRunner {
  run<T>(workspaceId: string, fn: () => Promise<T>): Promise<T>;
}
