// Postgres side of the Scheduler jobs (AC-R32.6, AC-R13.2b). UNVERIFIED: written without a database.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { DemoCopyGone, DemoCopyNotDue, type DemoCopyStore } from "./index.ts";

const PAGE = 100;
type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

/**
 * Lists through expired_demo_workspaces() (migration 0007, SECURITY DEFINER), because RLS limits the Worker to one workspace.
 * `client` is the Worker's plain client, not inside a workspace.
 * delete calls purge_demo_workspace() (migration 0010, SECURITY DEFINER, owned by ap_demo_purger). The function re-checks in the
 * database that the workspace is a Demo_Copy past demo_expires_at (database clock), removes every tenant row including the
 * append-only ledgers, and returns per-table counts, or NULL when the workspace is already gone (reported as DemoCopyGone).
 * The client must autocommit (a pool connection, not an open transaction), so one failed purge cannot abort the copies after it;
 * each purge is then its own transaction. `onPurged` receives the id and counts only, never row content. demoCleanupHandler still skips the workspace that owns the
 * running job, because that job row would be deleted under it; a lone expired copy waits for another workspace's job.
 */
export function createPgDemoCopyStore(client: Pick<TxClient, "query">, onPurged?: (id: string, counts: Record<string, number>) => void): DemoCopyStore {
  return {
    // The function pages oldest first (default 100). Ids to skip are fetched too, so the limit is widened by their count and
    // they are dropped here; later ids are then reachable even when the oldest ones keep failing.
    listExpired: async (at, skip = []) =>
      rowsOf(await client.query("SELECT id FROM expired_demo_workspaces($1::timestamptz, $2::integer)", [at.toISOString(), PAGE + skip.length]))
        .map((r) => String(r.id))
        .filter((id) => !skip.includes(id))
        .slice(0, PAGE),
    delete: async (id) => {
      let counts: unknown;
      try {
        counts = rowsOf(await client.query("SELECT purge_demo_workspace($1::uuid) AS counts", [id]))[0]?.counts;
      } catch (e) {
        // 42501 is the function's refusal for a copy the database clock does not yet call expired (clock skew with the app).
        if ((e as { code?: string }).code === "42501" && /not an expired demo copy/.test((e as Error).message)) throw new DemoCopyNotDue();
        throw e;
      }
      if (counts === null || counts === undefined) throw new DemoCopyGone();
      onPurged?.(id, counts as Record<string, number>);
    },
  };
}

/** Reads one workspace's clock offset and stall window inside its own workspace. */
export async function loadWorkspaceContext(client: TxClient, workspaceId: string): Promise<{ workspaceId: string; clockOffsetDays: number; stallWindowDays: number }> {
  return withWorkspace(client, workspaceId, async (tx) => {
    const row = rowsOf(await tx.query("SELECT clock_offset_days, stall_window_days FROM workspaces WHERE id = $1::uuid", [workspaceId]))[0];
    if (!row) throw new Error("workspace not found");
    return { workspaceId, clockOffsetDays: Number(row.clock_offset_days), stallWindowDays: Number(row.stall_window_days) };
  });
}

const LIST_PAGE = 500;
const MAX_LIST_PAGES = 1000;

/**
 * Every workspace id the Scheduler should tick, through list_workspace_ids() (migration 0013, SECURITY DEFINER, ids only).
 * Pages by id until a short page. `client` is the Scheduler's plain autocommitting client, not inside a workspace.
 * UNVERIFIED: written without a database.
 */
export function createPgWorkspaceLister(client: Pick<TxClient, "query">): () => Promise<string[]> {
  return async () => {
    const ids: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const rows = rowsOf(await client.query("SELECT id FROM list_workspace_ids($1::uuid, $2::integer)", [after, LIST_PAGE]));
      for (const r of rows) ids.push(String(r.id));
      if (rows.length < LIST_PAGE) break;
      after = String(rows[rows.length - 1].id);
    }
    return ids;
  };
}
