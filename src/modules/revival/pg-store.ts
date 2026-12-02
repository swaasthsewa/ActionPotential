// Postgres Opportunity store for revival and next-action facts (AC-R10.1, AC-R9.2). UNVERIFIED: written without a database.
// Column names follow db/migrations/0003 (opportunities). The table keeps stage, value (minor units), last activity, stall
// reason and revival score. Message counts, who wrote last and recent items are not columns; the caller loads them from interactions.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { STAGES, type Stage } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export interface OpportunityRecord {
  id: string;
  personId: string;
  stage: Stage;
  /** ISO time, or null when the row has no activity yet. */
  lastActivityAt: string | null;
  /** Rupees (value_minor is paise). Null when none was quoted. */
  valueQuoted: number | null;
  stallReason: string | null;
  /** A Simulator port read the stall reason (opportunities.stall_reason_simulated, CR1-R14.1). */
  stallReasonSimulated: boolean;
  /** 0 to 100, or null before the first score. */
  revivalScore: number | null;
}

export interface OpportunityStore {
  /**
   * Open opportunities (stage new, contacted, quoted or negotiating), highest score first. Closed deals (won, lost, migration
   * 0022) are never listed, so the Revival_Engine never scores or revives them (CR1-R31.1).
   */
  listOpen(workspaceId: string): Promise<OpportunityRecord[]>;
  saveAssessment(workspaceId: string, id: string, a: Assessment): Promise<void>;
}

/** `stallReasonSimulated`: the reading came from a Simulator port (StallReading.simulated). Absent reads as false. */
export interface Assessment {
  stallReason: string;
  revivalScore: number;
  stallReasonSimulated?: boolean;
}

const toRecord = (r: Row): OpportunityRecord => ({
  id: String(r.id),
  personId: String(r.person_id),
  stage: r.stage as Stage,
  lastActivityAt: r.last_activity_at == null ? null : iso(r.last_activity_at),
  valueQuoted: r.value_minor == null ? null : Number(r.value_minor) / 100,
  stallReason: r.stall_reason == null ? null : String(r.stall_reason),
  stallReasonSimulated: r.stall_reason_simulated === true,
  revivalScore: r.revival_score == null ? null : Number(r.revival_score),
});

export function createPgOpportunityStore(client: TxClient): OpportunityStore {
  return {
    listOpen: (ws) =>
      withWorkspace(client, ws, async (tx) =>
        rowsOf(
          await tx.query(
            "SELECT id, person_id, stage, last_activity_at, value_minor, stall_reason, stall_reason_simulated, revival_score FROM opportunities WHERE workspace_id = $1::uuid AND stage = ANY($2::text[]) ORDER BY revival_score DESC NULLS LAST, id",
            [ws, [...STAGES]],
          ),
        ).map(toRecord),
      ),
    saveAssessment: (ws, id, a) =>
      withWorkspace(client, ws, async (tx) => {
        const r = await tx.query(
          "UPDATE opportunities SET stall_reason = $3, revival_score = $4::numeric, stall_reason_simulated = $5 WHERE id = $1::uuid AND workspace_id = $2::uuid",
          [id, ws, a.stallReason, a.revivalScore, a.stallReasonSimulated === true],
        );
        if (countOf(r) !== 1) throw new Error("opportunity not found");
      }),
  };
}
