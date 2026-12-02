// Postgres side of the heartbeats (CR1-R54.1, migration 0034). process_heartbeats is a platform table without row-level
// security; ap_app (the Worker, the Scheduler and /api/health) and ap_ops may read and upsert it. `client` is an
// autocommitting client (a pool), not a workspace transaction: a heartbeat belongs to no workspace.
import type { TxClient } from "../tenancy/index.ts";
import { PROCESSES, type HeartbeatStore, type ProcessName } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];
const isProcess = (p: unknown): p is ProcessName => typeof p === "string" && (PROCESSES as readonly string[]).includes(p);

export function createPgHeartbeatStore(client: Pick<TxClient, "query">): HeartbeatStore {
  return {
    async beat(h) {
      // `at` only moves forward, so a late write from a stepped-back clock cannot make a live process look older.
      await client.query(
        "INSERT INTO process_heartbeats (process, instance, started_at, at, commit) VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5) " +
          "ON CONFLICT (process, instance) DO UPDATE SET at = greatest(process_heartbeats.at, EXCLUDED.at), commit = EXCLUDED.commit",
        [h.process, h.instance, h.startedAt.toISOString(), h.at.toISOString(), h.commit],
      );
    },
    async newest() {
      const out: Partial<Record<ProcessName, Date>> = {};
      for (const r of rowsOf(await client.query("SELECT process, max(at) AS at FROM process_heartbeats GROUP BY process"))) {
        if (isProcess(r.process) && r.at !== null && r.at !== undefined) out[r.process] = new Date(r.at as string | Date);
      }
      return out;
    },
  };
}
