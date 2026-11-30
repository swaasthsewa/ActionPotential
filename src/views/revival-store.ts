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
