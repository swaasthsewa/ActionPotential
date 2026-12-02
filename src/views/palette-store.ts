// Postgres reader for GET /api/palette (CR-01 task 46.1; CR1-R47.1). One workspace transaction (forced RLS, role ap_app) reads
// the people whose name or organisation contains the query and the newest event's id. It selects the person's id, display
// name and organisation name only: no email, phone, title, fact or source text ever leaves this query. A person who withdrew
// or was erased is not listed (AC-R12.4a), nor is a merged-away person or one only named in someone else's message
// (LISTED_PERSON_SQL). Pure ranking of the whole result list is in src/views/palette.ts.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { LISTED_PERSON_SQL } from "../modules/identity/pg-store.ts";
import type { PaletteSearchDeps, PalettePerson } from "./palette.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/** The query as a LIKE operand: `\`, `%` and `_` are escaped (backslash is Postgres's default LIKE escape). */
export const likeEscape = (q: string): string => q.replace(/[\\%_]/g, (c) => `\\${c}`);

const PEOPLE_SQL =
  "SELECT p.id, p.display_name, o.name AS org " +
  "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
  "WHERE p.workspace_id = $1::uuid AND p.status = 'active' " +
  `AND ${LISTED_PERSON_SQL} ` +
  "AND (p.display_name ILIKE $2 OR o.name ILIKE $2) " +
  // Best first: the name starts with the query, then a word of the name does, then the name contains it, then the organisation.
  "ORDER BY CASE WHEN p.display_name ILIKE $3 THEN 0 WHEN p.display_name ILIKE $4 THEN 1 WHEN p.display_name ILIKE $2 THEN 2 ELSE 3 END, " +
  "lower(p.display_name), p.id " +
  "LIMIT $5";

export function createPgPaletteStore(client: TxClient): Pick<PaletteSearchDeps, "search"> {
  return {
    search: (ws, query, limit) =>
      withWorkspace(client, ws, async (tx) => {
        let people: PalettePerson[] = [];
        if (query !== "" && limit > 0) {
          const q = likeEscape(query);
          people = rowsOf(await tx.query(PEOPLE_SQL, [ws, `%${q}%`, `${q}%`, `% ${q}%`, limit])).map((r) => ({
            id: String(r.id),
            name: String(r.display_name),
            organisation: r.org == null ? null : String(r.org),
          }));
        }
        const ev = rowsOf(await tx.query("SELECT id FROM events WHERE workspace_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 1", [ws]))[0];
        return { people, latestEventId: ev ? String(ev.id) : null };
      }),
  };
}
