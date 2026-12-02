// Postgres read for "Export a person" on the /admin Data and privacy tab (CR-01 task 52.4; CR1-R51.2, AC-R12.7, AC-R40.8).
// Reads only, one workspace transaction, forced RLS. Finds listed people by name (a merged-away person and a person only named
// in someone else's message are not listed, as on /people). Erased people are left out: their details are gone.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { LISTED_PERSON_SQL } from "../modules/identity/pg-store.ts";
import { EXPORT_PICKER_LIMIT, type ExportCandidate } from "./admin-privacy.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** `%`, `_` and `\` in the search are matched as themselves. */
export const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function findPeopleForExport(client: TxClient, ws: string, search: string): Promise<ExportCandidate[]> {
  return withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT p.id, p.display_name, p.status FROM people p WHERE p.workspace_id = $1::uuid AND p.status <> 'erased' " +
          `AND p.display_name ILIKE '%' || $2::text || '%' ESCAPE '\\' AND ${LISTED_PERSON_SQL} ` +
          "ORDER BY lower(p.display_name), p.id LIMIT $3",
        [ws, likeEscape(search), EXPORT_PICKER_LIMIT],
      ),
    ).map((r) => ({ id: String(r.id), name: String(r.display_name), status: r.status === "withdrawn" ? "withdrawn" : "active" })),
  );
}
