// Postgres side of a quick lead's identity resolution (CR-02 W2-C4; CR2-R20.2, CR2-P8). Reads only. Call inside the caller's
// withWorkspace transaction: forced RLS scopes every query to the workspace.
// Candidates are the holders of the new email or phone (any status but erased: a withdrawn person still holds their own
// details) and the listed people with the same name at the same organisation (LISTED_PERSON_SQL, so a person merged away or
// only named in someone else's message is not one).
import type { TxClient } from "../../platform/tenancy/index.ts";
import { LISTED_PERSON_SQL } from "./pg-store.ts";
import { possibleMatches, type ManualIdentity, type MatchCandidate, type PossibleMatch } from "./manual-match.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

const CANDIDATE_COLS =
  "p.id, p.display_name, p.status, o.name AS org, " +
  "coalesce((SELECT array_agg(i.value_normalised ORDER BY i.value_normalised) FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.kind = 'email'), '{}') AS emails, " +
  "coalesce((SELECT array_agg(i.value_normalised ORDER BY i.value_normalised) FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.kind = 'phone'), '{}') AS phones";

const toCandidate = (r: Row): MatchCandidate => ({
  personId: String(r.id),
  name: r.display_name == null ? null : String(r.display_name),
  organisation: r.org == null ? null : String(r.org),
  status: r.status === "withdrawn" ? "withdrawn" : "active",
  emails: strs(r.emails),
  phones: strs(r.phones),
});

/** The people the new details may belong to, strongest sign first. `except` leaves out the new person's own row. */
export async function findPossibleMatches(tx: TxClient, ws: string, input: ManualIdentity, except?: string): Promise<PossibleMatch[]> {
  const values = [input.email, input.phone].filter((v): v is string => v !== null);
  const rows = rowsOf(
    await tx.query(
      `SELECT ${CANDIDATE_COLS} FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id ` +
        "WHERE p.workspace_id = $1::uuid AND p.status <> 'erased' AND ($4::uuid IS NULL OR p.id <> $4::uuid) AND (" +
        "EXISTS (SELECT 1 FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.value_normalised = ANY($2::text[]) " +
        "AND ((i.kind = 'email' AND i.value_normalised = $5) OR (i.kind = 'phone' AND i.value_normalised = $6))) " +
        `OR ($3::text <> '' AND lower(btrim(regexp_replace(p.display_name, '\\s+', ' ', 'g'))) = lower($7) AND lower(btrim(regexp_replace(coalesce(o.name, ''), '\\s+', ' ', 'g'))) = lower($3) AND ${LISTED_PERSON_SQL})` +
        ") ORDER BY p.id LIMIT 20",
      [ws, values, input.organisation ?? "", except ?? null, input.email ?? "", input.phone ?? "", input.name],
    ),
  );
  return possibleMatches(input, rows.map(toCandidate));
}
