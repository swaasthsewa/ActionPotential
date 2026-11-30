// Postgres reader for the Imports pages. UNVERIFIED: written without a database. Reads only; RLS scopes by workspace.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import type { ImportRecord } from "./imports.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const IMPORTS_LIMIT = 100;

const toRecord = (r: Row): ImportRecord => ({
  id: String(r.id),
  source: String(r.source),
  status: String(r.status),
  counts: r.counts && typeof r.counts === "object" ? (r.counts as Record<string, unknown>) : {},
  errors: Array.isArray(r.errors) ? r.errors : [],
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
});

const COLUMNS = "id, source, status, counts, errors, created_at";

export interface ImportsReader {
  list(workspaceId: string): Promise<ImportRecord[]>;
  /** Null for an id that is not a UUID or not in this Workspace. */
  get(workspaceId: string, id: string): Promise<ImportRecord | null>;
}

export function createPgImportsReader(client: TxClient): ImportsReader {
  return {
    list: (ws) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(await tx.query(`SELECT ${COLUMNS} FROM imports WHERE workspace_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT $2`, [ws, IMPORTS_LIMIT])).map(toRecord),
      ),
    get: async (ws, id) => {
      if (!UUID.test(id)) return null;
      return withWorkspace(client, ws, async (tx) => {
        const row = rowsOf(await tx.query(`SELECT ${COLUMNS} FROM imports WHERE id = $1::uuid AND workspace_id = $2::uuid`, [id, ws]))[0];
        return row ? toRecord(row) : null;
      });
    },
  };
}
