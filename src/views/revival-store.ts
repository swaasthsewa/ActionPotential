// Postgres reader for the Revival page. UNVERIFIED: written without a database. Reuses the Scheduler's Opportunity facts.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { createPgOpportunityStore } from "../modules/revival/pg-store.ts";
import { createPgRevivalStore } from "../job-deps.ts";
import { loadWorkspaceContext } from "../modules/scheduler-jobs/pg-store.ts";
import type { RevivalData } from "./revival.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

export async function loadRevivalData(client: TxClient, workspaceId: string): Promise<RevivalData> {
  const ctx = await loadWorkspaceContext(client, workspaceId);
  const opportunities = await createPgRevivalStore(client).listOpen(workspaceId);
  const stored = await createPgOpportunityStore(client).listOpen(workspaceId);
  const stallReasons: Record<string, string | null> = {};
  for (const s of stored) stallReasons[s.id] = s.stallReason;
  const ids = [...new Set(opportunities.map((o) => o.personId))];
  const names: Record<string, string> = {};
  if (ids.length > 0) {
    await withWorkspace(client, workspaceId, async (tx) => {
      for (const r of rowsOf(await tx.query("SELECT id, display_name FROM people WHERE workspace_id = $1::uuid AND id = ANY($2::uuid[]) AND status = 'active'", [workspaceId, ids]))) {
        names[String(r.id)] = String(r.display_name);
      }
    });
  }
  return { opportunities, stallReasons, names, ctx };
}

/**
 * AC-R10.5 (ReviveDeps.lastRevivedAt): when the newest Draft for the person was made after `since` (the deal's last interaction),
 * not counting skipped or blocked ones. A Draft made after a deal went quiet is an attempt to revive it.
 */
export async function lastDraftSince(client: TxClient, workspaceId: string, personId: string, since: string): Promise<string | null> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT max(created_at) AS at FROM drafts WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND created_at > $3::timestamptz AND status NOT IN ('skipped', 'blocked')",
        [workspaceId, personId, since],
      ),
    )[0];
    return r?.at == null ? null : r.at instanceof Date ? r.at.toISOString() : String(r.at);
  });
}
