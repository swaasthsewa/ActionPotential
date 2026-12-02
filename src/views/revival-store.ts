// Postgres reader for the Revival page and the Revive action (CR1-R2). Reuses the Scheduler's Opportunity facts.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createPgOpportunityStore } from "../modules/revival/pg-store.ts";
import { createPgRevivalStore } from "../job-deps.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import type { RevivalData, ReviveDeps } from "./revival.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

export async function loadRevivalData(client: TxClient, workspaceId: string): Promise<RevivalData> {
  const ctx = await loadWorkspaceContext(client, workspaceId);
  const opportunities = await createPgRevivalStore(client).listOpen(workspaceId);
  const stored = await createPgOpportunityStore(client).listOpen(workspaceId);
  const stallReasons: Record<string, string | null> = {};
  const stallSimulated = new Set<string>();
  for (const s of stored) {
    stallReasons[s.id] = s.stallReason;
    if (s.stallReasonSimulated) stallSimulated.add(s.id);
  }
  const ids = [...new Set(opportunities.map((o) => o.personId))];
  const names: Record<string, string> = {};
  if (ids.length > 0) {
    await withWorkspace(client, workspaceId, async (tx) => {
      for (const r of rowsOf(await tx.query("SELECT id, display_name FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[]) AND status = 'active'", [workspaceId, ids]))) {
        names[String(r.id)] = String(r.display_name);
      }
    });
  }
  return { opportunities, stallReasons, stallSimulated, names, ctx };
}

/** Drafts that count as an attempt to reach the person: every Draft except skipped and blocked ones. */
const COUNTED_DRAFT_SQL = "status NOT IN ('skipped', 'blocked')";
const isoOrNull = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

/**
 * AC-R10.5 (ReviveDeps.lastRevivedAt): when the newest Draft for the person was made after `since` (the deal's last interaction),
 * not counting skipped or blocked ones. A Draft made after a deal went quiet is an attempt to revive it.
 */
export async function lastDraftSince(client: TxClient, workspaceId: string, personId: string, since: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(
      await tx.query(
        `SELECT max(created_at) AS at FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND created_at > $3::timestamptz AND ${COUNTED_DRAFT_SQL}`,
        [workspaceId, personId, since],
      ),
    )[0];
    return isoOrNull(r?.at);
  });
}

/**
 * CR1-R5.2: the newest counted Draft of each person, in one query. The caller keeps it as the last revival only when it is later
 * than the deal's last interaction (revivedAfter in today.ts), which is the rule lastDraftSince applies in SQL.
 */
export async function lastDraftTimes(client: TxClient, workspaceId: string, personIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (personIds.length === 0) return out;
  await withWorkspace(client, workspaceId, async (tx) => {
    const rows = rowsOf(
      await tx.query(
        `SELECT person_id, max(created_at) AS at FROM drafts WHERE workspace_id = $1::uuid AND person_id = ANY($2::uuid[]) AND ${COUNTED_DRAFT_SQL} GROUP BY person_id`,
        [workspaceId, [...personIds]],
      ),
    );
    for (const r of rows) {
      const at = isoOrNull(r.at);
      if (at) out.set(String(r.person_id), at);
    }
  });
  return out;
}

/**
 * CR1-R2: people.minor_flag and the clear_no of the person's newest inbound interaction (the same row the revival store reads).
 * clear_no stays null when there is no inbound interaction or it was not assessed; reviveChecks reads that as a clear no.
 */
export async function reviveFacts(client: TxClient, workspaceId: string, personId: string): Promise<{ minor: boolean; lastInboundClearNo: boolean | null } | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT p.minor_flag, (SELECT i.clear_no FROM interactions i WHERE i.person_id = p.id AND i.workspace_id = p.workspace_id AND i.direction = 'inbound' " +
          "ORDER BY i.occurred_at DESC, i.id DESC LIMIT 1) AS last_clear_no FROM people p WHERE p.workspace_id = $1::uuid AND p.id = $2::uuid",
        [workspaceId, personId],
      ),
    )[0];
    if (!r) return null;
    return { minor: r.minor_flag !== false, lastInboundClearNo: typeof r.last_clear_no === "boolean" ? r.last_clear_no : null };
  });
}

/** The Postgres reads of ReviveDeps (CR1-R2). The Web process adds the engine, the gate and the context (src/web-data.ts). */
export function createPgReviveReads(client: TxClient): Pick<ReviveDeps, "loadOpportunity" | "stallReason" | "personFacts" | "lastRevivedAt"> {
  const revival = createPgRevivalStore(client);
  const opps = createPgOpportunityStore(client);
  return {
    loadOpportunity: async (ws, id) => (await revival.listOpen(ws)).find((o) => o.id === id) ?? null,
    stallReason: async (ws, id) => (await opps.listOpen(ws)).find((o) => o.id === id)?.stallReason ?? null,
    personFacts: (ws, personId) => reviveFacts(client, ws, personId),
    lastRevivedAt: (ws, personId, since) => lastDraftSince(client, ws, personId, since),
  };
}
