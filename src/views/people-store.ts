// Postgres readers for the People and Pipeline pages. UNVERIFIED: written without a database. Reads only; RLS scopes by workspace.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import type { Stage } from "../modules/revival/index.ts";
import { loadPersonFacts, TODAY_PEOPLE_LIMIT } from "./today-store.ts";
import type { PeopleLoad, PersonRecord, TimelineRecord } from "./people.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TIMELINE_LIMIT = 200;

type Loaded = Extract<PeopleLoad, { ok: true }>;

async function load(client: TxClient, ws: string, only?: string): Promise<Loaded> {
  const ctx = await loadWorkspaceContext(client, ws);
  const { facts, opportunities } = await loadPersonFacts(client, ws, only);
  const info = await withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT p.id, p.display_name, p.status, o.name AS org, " +
          "(SELECT max(i.occurred_at) FROM interactions i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id) AS last_at " +
          "FROM people p LEFT JOIN organisations o ON o.id = p.organisation_id AND o.workspace_id = p.workspace_id " +
          "WHERE p.workspace_id = $1::uuid AND ($3::uuid IS NULL OR p.id = $3::uuid) ORDER BY p.created_at DESC, p.id DESC LIMIT $2",
        [ws, TODAY_PEOPLE_LIMIT, only ?? null],
      ),
    ),
  );
  const byPerson = new Map(info.map((r) => [String(r.id), r]));
  const stageOf = new Map<string, { stage: Stage; at: string }>();
  for (const o of opportunities) {
    const prev = stageOf.get(o.personId);
    if (!prev || o.lastInteractionAt > prev.at) stageOf.set(o.personId, { stage: o.stage, at: o.lastInteractionAt });
  }
  const people: PersonRecord[] = [];
  for (const f of facts) {
    const r = byPerson.get(f.personId);
    if (!r) continue;
    people.push({
      personId: f.personId,
      name: String(r.display_name),
      organisation: r.org == null ? null : String(r.org),
      status: f.facts.status,
      stage: stageOf.get(f.personId)?.stage ?? null,
      lastInteractionAt: r.last_at == null ? null : iso(r.last_at),
      facts: f.facts,
    });
  }
  return { ok: true, people, ctx };
}

export const loadPeople = (client: TxClient, ws: string): Promise<Loaded> => load(client, ws);

/** Null person for an id that is not a UUID or not in this Workspace. */
export async function loadPersonDetail(client: TxClient, ws: string, id: string): Promise<{ ok: true; person: PersonRecord | null; timeline: TimelineRecord[]; ctx: Loaded["ctx"] }> {
  if (!UUID.test(id)) return { ok: true, person: null, timeline: [], ctx: await loadWorkspaceContext(client, ws) };
  const { people, ctx } = await load(client, ws, id);
  const person = people[0] ?? null;
  if (!person || person.status !== "active") return { ok: true, person, timeline: [], ctx };
  const timeline = await withWorkspace(client, ws, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT i.id, i.occurred_at, i.channel, i.direction, i.summary, s.kind AS source_kind, s.author_label, left(s.text, 400) AS quote " +
          "FROM interactions i LEFT JOIN source_items s ON s.id = i.source_item_id AND s.workspace_id = i.workspace_id " +
          "WHERE i.workspace_id = $1::uuid AND i.person_id = $2::uuid ORDER BY i.occurred_at DESC, i.id DESC LIMIT $3",
        [ws, id, TIMELINE_LIMIT],
      ),
    ).map(
      (r): TimelineRecord => ({
        id: String(r.id),
        occurredAt: iso(r.occurred_at),
        channel: String(r.channel),
        direction: String(r.direction),
        summary: r.summary == null ? null : String(r.summary),
        sourceKind: r.source_kind == null ? null : String(r.source_kind),
        sourceAuthor: r.author_label == null ? null : String(r.author_label),
        quote: r.quote == null ? null : String(r.quote),
      }),
    ),
  );
  return { ok: true, person, timeline, ctx };
}
