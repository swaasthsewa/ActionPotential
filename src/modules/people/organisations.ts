// Organisations (CR1-R7.1, AC-R9.1): identity save, the PersonWriter (Visitor_Form and card capture), the card confirm and the
// demo seed all store a person's organisation through these helpers, so one workspace holds one row per organisation name.
// Names match after trimming, collapsing white space and ignoring case ("Lakshmi  Schools" and "lakshmi schools" are one row).
// Call inside withWorkspace: forced RLS scopes every query to the workspace.
import type { TxClient } from "../../platform/tenancy/index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);

/** The name as stored: trimmed, each run of white space made one space, case kept as first written. Empty for a blank name. */
export function organisationName(name: string | null | undefined): string {
  return (name ?? "").replace(/\s+/g, " ").trim();
}

/** The matching key: the stored form, lowercased. Two spellings with the same key are one organisation. */
export function organisationKey(name: string | null | undefined): string {
  return organisationName(name).toLowerCase();
}

// The SQL side of organisationKey. Postgres lowers both sides, so the comparison does not depend on JavaScript's case rules.
const KEY_SQL = "lower(btrim(regexp_replace(name, '\\s+', ' ', 'g')))";

/**
 * The id of the workspace's organisation with this name, inserted when there is none. Null for a blank name. A transaction-scoped
 * advisory lock on the workspace and key serialises two writers of the same new name, so a race cannot make two rows (the table
 * has no unique key on the name). With older duplicate rows, the oldest one is used.
 */
export async function upsertOrganisation(tx: TxClient, workspaceId: string, name: string | null | undefined): Promise<string | null> {
  const stored = organisationName(name);
  if (stored === "") return null;
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1 || lower($2), 0))", [`organisation:${workspaceId}:`, stored]);
  const hit = rowsOf(
    await tx.query(`SELECT id FROM organisations WHERE workspace_id = $1::uuid AND ${KEY_SQL} = lower($2) ORDER BY created_at, id LIMIT 1`, [workspaceId, stored]),
  )[0];
  if (hit) return String(hit.id);
  const made = rowsOf(await tx.query("INSERT INTO organisations (workspace_id, name) VALUES ($1::uuid, $2) RETURNING id", [workspaceId, stored]))[0];
  if (!made) throw new Error("the organisation was not stored");
  return String(made.id);
}

/**
 * Links the person to the organisation with this name (upserted). A blank name changes nothing. With `keepHeld`, a person who
 * already has an organisation keeps it: the Visitor_Form and a card capture may match someone else's email or phone, and must
 * not overwrite what is held. Returns the organisation id now set, or null when nothing was set.
 */
export async function linkPersonOrganisation(
  tx: TxClient,
  workspaceId: string,
  personId: string,
  name: string | null | undefined,
  opts: { keepHeld: boolean },
): Promise<string | null> {
  if (organisationName(name) === "") return null;
  // The person row is locked first, so a kept organisation makes no new organisation row and a concurrent link waits.
  const person = rowsOf(await tx.query("SELECT organisation_id FROM people WHERE id = $1::uuid AND workspace_id = $2::uuid FOR UPDATE", [personId, workspaceId]))[0];
  if (!person || (opts.keepHeld && person.organisation_id != null)) return null;
  const orgId = await upsertOrganisation(tx, workspaceId, name);
  if (orgId === null) return null;
  const r = await tx.query("UPDATE people SET organisation_id = $3::uuid WHERE id = $1::uuid AND workspace_id = $2::uuid", [personId, workspaceId, orgId]);
  return countOf(r) === 1 ? orgId : null;
}
