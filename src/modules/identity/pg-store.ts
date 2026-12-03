// Postgres PersonDirectory and IdentityStore (AC-R8.1 to AC-R8.6, AC-R12.4b). UNVERIFIED: written without a database.
// Column names follow db/migrations/0003.
// PersonDirectory reads people.status and the first phone and email rows of identities (kind 'phone' holds E.164, kind 'email' lowercase).
// IdentityStore ids are strings such as p_<sourceItemId>, but people.id and merges.id are uuid, so ids map to a deterministic
// uuid with identityUuid (a UUID passes through unchanged). The table columns cannot hold a whole IdentityPerson (facts,
// source item ids, organisation text) or a Proposal, so those ride as `facts` rows of kind identity_person and identity_proposal.
// A merged-away person keeps its people row because merges reference it.
import { createHash } from "node:crypto";
// setStatus writes one masked person.status_change audit row in its transaction (CR1-R3.2); save links organisations (CR1-R7.1).
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { organisationKey, upsertOrganisation } from "../people/organisations.ts";
import type { PersonContact, PersonDirectory } from "../drafts/index.ts";
import { isAnchor, type IdentityPerson, type IdentityState, type IdentityStore, type Merge, type Proposal, type SourceItem } from "./index.ts";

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
    setStatus: (ws, personId, status, by) =>
      withWorkspace(client, ws, async (tx) => {
        const id = identityUuid(ws, personId);
        // The CTE reads the old status under a row lock, so the audit row names the change that really happened.
        const r = await tx.query(
          "WITH old AS (SELECT id, status FROM people WHERE id = $1::uuid AND workspace_id = $2::uuid FOR UPDATE) " +
            "UPDATE people p SET status = $3 FROM old WHERE p.id = old.id AND p.workspace_id = $2::uuid RETURNING old.status AS before",
          [id, ws, status],
        );
        if (countOf(r) !== 1) throw new Error("person not found");
        const before = rowsOf(r)[0]?.before;
        if (before === status) return;
        await recordAudit(tx, by.ctx, {
          actor: by.actor,
          action: "person.status_change",
          entity: "person",
          entityId: id,
          before: { status: before == null ? null : String(before) },
          after: { status },
        });
      }),
  };
}

const displayName = (p: IdentityPerson): string => p.name?.trim() || p.emails[0] || p.phones[0] || "Unknown";

/**
 * SQL condition (alias `p` for people) for a person the People, Pipeline and Today pages list: not merged away (the row is
 * kept for the merge snapshot) and not a mention only (someone named in another person's message, AC-R8.2).
 */
export const LISTED_PERSON_SQL =
  "NOT EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = p.workspace_id AND m.merged_person_id = p.id AND m.status = 'applied') " +
  "AND NOT EXISTS (SELECT 1 FROM facts mf WHERE mf.workspace_id = p.workspace_id AND mf.person_id = p.id AND mf.kind = 'identity_person' AND (mf.value ->> 'mentionOnly') = 'true')";

/**
 * People made outside identity resolution, as anchor items (PipelineDeps.anchors): a Visitor_Form visitor, a seeded person,
 * a saved card. identityUuid gives every pipeline person a version 5 uuid; rows made by INSERT get uuid_v7 (version 7), so the
 * version digit tells them apart without a new column. Erased people take no part (nothing is left to match on).
 */
export async function loadAnchors(client: TxClient, ws: string): Promise<SourceItem[]> {
  return withWorkspace(client, ws, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        "SELECT p.id, p.display_name, o.name AS org, " +
          "coalesce((SELECT array_agg(i.value_normalised ORDER BY i.value_normalised) FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.kind = 'email'), '{}') AS emails, " +
          "coalesce((SELECT array_agg(i.value_normalised ORDER BY i.value_normalised) FROM identities i WHERE i.workspace_id = p.workspace_id AND i.person_id = p.id AND i.kind = 'phone'), '{}') AS phones " +
          "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
          "WHERE p.workspace_id = $1::uuid AND substr(p.id::text, 15, 1) <> '5' AND p.status <> 'erased' " +
          // A quick lead's person a reviewer merged into an existing one (CR2-R20.2) is not an anchor any more.
          "AND NOT EXISTS (SELECT 1 FROM merges m WHERE m.workspace_id = p.workspace_id AND m.merged_person_id = p.id AND m.status = 'applied') ORDER BY p.id",
        [ws],
      ),
    );
    return rows.map((r) => ({
      id: `anchor:${String(r.id)}`,
      personId: String(r.id),
      name: String(r.display_name),
      organisation: r.org == null ? null : String(r.org),
      emails: (r.emails as unknown[]).map(String),
      phones: (r.phones as unknown[]).map(String),
    }));
  });
}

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
        // Each person's organisation is upserted and linked (CR1-R7.1). A person resolved with no organisation keeps the one held.
        const orgIds = new Map<string, string | null>();
        const orgOf = async (p: IdentityPerson): Promise<string | null> => {
          const key = organisationKey(p.organisation);
          if (key === "") return null;
          if (!orgIds.has(key)) orgIds.set(key, await upsertOrganisation(tx, ws, p.organisation));
          return orgIds.get(key) ?? null;
        };
        for (const p of everyone.values()) {
          await tx.query(
            "INSERT INTO people (id, workspace_id, display_name, organisation_id) VALUES ($1::uuid, $2::uuid, $3, $4::uuid) " +
              "ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name, organisation_id = coalesce(EXCLUDED.organisation_id, people.organisation_id)",
            [uid(p.id), ws, displayName(p), await orgOf(p)],
          );
        }
        // Only the identities of people this store manages are replaced: people made outside identity resolution (a Visitor_Form
        // visitor, a card capture, the demo's seeded deal) keep their email and phone rows. Deleting every row of the workspace
        // left those people with no way to be reached, and moved their address to the imported duplicate.
        const managed = new Set([...everyone.keys()].map(uid));
        const before = rowsOf(
          await tx.query(
            "SELECT person_id FROM facts WHERE workspace_id = $1::uuid AND kind = 'identity_person' AND person_id IS NOT NULL " +
              "UNION SELECT survivor_person_id FROM merges WHERE workspace_id = $1::uuid UNION SELECT merged_person_id FROM merges WHERE workspace_id = $1::uuid",
            [ws],
          ),
        );
        for (const r of before) managed.add(String(r.person_id));
        const managedIds = [...managed].sort();
        await tx.query("DELETE FROM identities WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[])", [ws, managedIds]);
        // Two people can hold the same address after an undone merge (both snapshots keep it). The last writer takes the row, so
        // anchors are written last: the person made outside resolution keeps their own address (CR1-R34a.1).
        for (const p of [...state.people].sort((a, b) => Number(isAnchor(a)) - Number(isAnchor(b)))) {
          const rows: [string, string][] = [...p.emails.map((v) => ["email", v] as [string, string]), ...p.phones.map((v) => ["phone", v] as [string, string])];
          for (const [kind, value] of rows) {
            await tx.query(
              "INSERT INTO identities (workspace_id, person_id, kind, value_normalised) VALUES ($1::uuid, $2::uuid, $3, $4) " +
                "ON CONFLICT (workspace_id, kind, value_normalised) DO UPDATE SET person_id = EXCLUDED.person_id WHERE identities.person_id = ANY($5::uuid[])",
              [ws, uid(p.id), kind, value, managedIds],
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
