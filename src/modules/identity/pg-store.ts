// Postgres PersonDirectory and IdentityStore (AC-R8.1 to AC-R8.6, AC-R12.4b). UNVERIFIED: written without a database.
// Column names follow db/migrations/0003.
// PersonDirectory reads people.status and the first phone and email rows of identities (kind 'phone' holds E.164, kind 'email' lowercase).
// IdentityStore ids are strings such as p_<sourceItemId>, but people.id and merges.id are uuid, so ids map to a deterministic
// uuid with identityUuid (a UUID passes through unchanged). The table columns cannot hold a whole IdentityPerson (facts,
// source item ids, organisation text) or a Proposal, so those ride as `facts` rows of kind identity_person and identity_proposal.
// A merged-away person keeps its people row because merges reference it.
import { createHash } from "node:crypto";
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import type { PersonContact, PersonDirectory } from "../drafts/index.ts";
import type { IdentityPerson, IdentityState, IdentityStore, Merge, Proposal } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);
const parseJson = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stable uuid for a domain id inside one workspace (name-based, version 5 layout, SHA-256 source). */
export function identityUuid(workspaceId: string, id: string): string {
  if (UUID.test(id)) return id.toLowerCase();
  const h = createHash("sha256").update(`${workspaceId}:${id}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const IDENTITY_SQL = (kind: string): string =>
  `(SELECT i.value_normalised FROM identities i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.kind = '${kind}' ORDER BY i.created_at, i.id LIMIT 1)`;

export function createPgPersonDirectory(client: TxClient): PersonDirectory {
  return {
    get: (ws, personId) =>
      withWorkspace(client, ws, async (tx) => {
        const rows = rowsOf(
          await tx.query(
            `SELECT p.id, p.status, ${IDENTITY_SQL("phone")} AS phone, ${IDENTITY_SQL("email")} AS email FROM people p WHERE p.id = $1::uuid AND p.workspace_id = $2::uuid`,
            [identityUuid(ws, personId), ws],
          ),
        );
        const r = rows[0];
        if (!r) return null;
        // The id comes back in the form the caller used, so pipeline ids (p_<item>) stay comparable.
        return { id: personId, status: r.status as PersonContact["status"], phoneE164: r.phone == null ? null : String(r.phone), email: r.email == null ? null : String(r.email) };
      }),
    setStatus: (ws, personId, status) =>
      withWorkspace(client, ws, async (tx) => {
        const r = await tx.query("UPDATE people SET status = $3 WHERE id = $1::uuid AND workspace_id = $2::uuid", [identityUuid(ws, personId), ws, status]);
        if (countOf(r) !== 1) throw new Error("person not found");
      }),
  };
}

const displayName = (p: IdentityPerson): string => p.name?.trim() || p.emails[0] || p.phones[0] || "Unknown";

export function createPgIdentityStore(client: TxClient): IdentityStore {
  return {
    load: (ws) =>
      withWorkspace(client, ws, async (tx) => {
        const kindRows = async (kind: string): Promise<unknown[]> =>
          rowsOf(await tx.query("SELECT value FROM facts WHERE workspace_id = $1::uuid AND kind = $2 ORDER BY value ->> 'id'", [ws, kind])).map((r) => parseJson(r.value));
        const people = (await kindRows("identity_person")) as IdentityPerson[];
        const proposals = (await kindRows("identity_proposal")) as Proposal[];
        const merges = rowsOf(await tx.query("SELECT snapshot FROM merges WHERE workspace_id = $1::uuid ORDER BY (snapshot ->> 'seq')::int, id", [ws])).map((r) => parseJson<Merge>(r.snapshot));
        return { people, merges, proposals } satisfies IdentityState;
      }),

    save: (ws, state) =>
      withWorkspace(client, ws, async (tx) => {
        const uid = (id: string): string => identityUuid(ws, id);
        // Merged-away people stay as rows because merges reference them.
        const everyone = new Map<string, IdentityPerson>();
        for (const m of state.merges) for (const p of [m.snapshot.survivor, m.snapshot.merged]) everyone.set(p.id, p);
        for (const p of state.people) everyone.set(p.id, p);
        for (const p of everyone.values()) {
          await tx.query(
            "INSERT INTO people (id, workspace_id, display_name) VALUES ($1::uuid, $2::uuid, $3) ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name",
            [uid(p.id), ws, displayName(p)],
          );
        }
        await tx.query("DELETE FROM identities WHERE workspace_id = $1::uuid", [ws]);
        for (const p of state.people) {
          const rows: [string, string][] = [...p.emails.map((v) => ["email", v] as [string, string]), ...p.phones.map((v) => ["phone", v] as [string, string])];
          for (const [kind, value] of rows) {
            await tx.query(
              "INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4) ON CONFLICT (workspace_id, kind, value_normalised) DO UPDATE SET person_id = EXCLUDED.person_id",
              [ws, uid(p.id), kind, value],
            );
          }
        }
        await tx.query("DELETE FROM facts WHERE workspace_id = $1::uuid AND kind IN ('identity_person', 'identity_proposal')", [ws]);
        for (const p of state.people) {
          await tx.query("INSERT INTO facts (workspace_id, person_id, kind, value, status) VALUES ($1::uuid, $2::uuid, 'identity_person', $3::jsonb, 'confirmed')", [ws, uid(p.id), JSON.stringify(p)]);
        }
        for (const pr of state.proposals) {
          await tx.query("INSERT INTO facts (workspace_id, kind, value, status) VALUES ($1::uuid, 'identity_proposal', $2::jsonb, 'proposed')", [ws, JSON.stringify(pr)]);
        }
        for (const m of state.merges) {
          await tx.query(
            `INSERT INTO merges (id, workspace_id, survivor_person_id, merged_person_id, rule, status, snapshot)
             VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7::jsonb)
             ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, snapshot = EXCLUDED.snapshot`,
            [uid(m.id), ws, uid(m.survivorId), uid(m.mergedId), m.rule, m.status, JSON.stringify(m)],
          );
        }
        await tx.query("DELETE FROM merges WHERE workspace_id = $1::uuid AND NOT (id = ANY($2::uuid[]))", [ws, state.merges.map((m) => uid(m.id))]);
      }),
  };
}
