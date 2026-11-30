// Tenancy (AC-R25.1, AC-R25.3): one transaction per request or job with app.workspace_id set.
export interface TxClient {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withWorkspace<T>(client: TxClient, workspaceId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
  if (!UUID.test(workspaceId)) throw new Error("workspace id must be a UUID");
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
