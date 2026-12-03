// Postgres reader for the Passport wallet's names on `/consent` (CR-02 W1-I1; CR2-R15.1). Reads display names of the workspace's
// own people only, inside withWorkspace, so forced RLS applies. Build it on workspaceClient() in the Web process (CR1-R1).
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The wallet asks only for the people of its newest receipts (WALLET_LATEST); anything longer is cut, never read in full. */
const MAX_IDS = 50;

export function createPgWalletNames(client: TxClient): (workspaceId: string, personIds: string[]) => Promise<ReadonlyMap<string, string>> {
  return async (ws, personIds) => {
    const ids = [...new Set(personIds.filter((id) => UUID.test(id)))].slice(0, MAX_IDS);
    if (ids.length === 0) return new Map();
    return withWorkspace(client, ws, async (tx) => {
      const rows = rowsOf(await tx.query("SELECT id, display_name FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[])", [ws, ids]));
      const names = new Map<string, string>();
      for (const r of rows) if (typeof r.display_name === "string") names.set(String(r.id), r.display_name);
      return names;
    });
  };
}
