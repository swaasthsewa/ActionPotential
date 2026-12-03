// Postgres reader for the Approval_Desk page. UNVERIFIED: written without a database. Reads only; the DraftService does every write.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import type { Draft, DraftStatus } from "../modules/drafts/index.ts";
import type { ApprovalRecord } from "./approvals.ts";
import type { ClosedDraftRecord } from "./approval-outcomes.ts";
import { isOutcome } from "../modules/outcomes/index.ts";
import { sourcesOf } from "../modules/drafts/pg-store.ts";
import { deskCampaignCondition } from "../modules/campaigns/desk-filter.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const parseJson = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);
export const APPROVALS_LIMIT = 100;

/** Same evidence_refs shape as the DraftStore: a bare array, or {"refs": [...], "subject": "...", "sources"?: [...]}. */
export function toApproval(r: Row): ApprovalRecord {
  const ev = parseJson(r.evidence_refs);
  const refs = Array.isArray(ev) ? ev : ((ev as { refs?: unknown[] } | null)?.refs ?? []);
  const subject = Array.isArray(ev) ? null : ((ev as { subject?: string | null } | null)?.subject ?? null);
  const draft: Draft = {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    personId: String(r.person_id),
    channel: r.channel as Draft["channel"],
    purpose: r.purpose as Draft["purpose"],
    body: String(r.body),
    subject,
    evidenceRefs: refs.map(String),
    status: r.status as DraftStatus,
    blockedReason: r.blocked_reason == null ? null : String(r.blocked_reason),
    approvedBy: r.approved_by == null ? null : String(r.approved_by),
    handedOverAt: r.handed_over_at == null ? null : iso(r.handed_over_at),
    createdAt: iso(r.created_at),
    simulated: r.simulated === true,
  };
  const sources = sourcesOf(ev);
  if (sources) draft.sources = sources;
  return { draft, personName: r.display_name == null ? null : String(r.display_name), personStatus: r.person_status as ApprovalRecord["personStatus"] };
}

/** The open drafts; with `campaignId`, only that campaign's (CR2-R27.3, the desk's `?campaign=` filter). */
export async function loadApprovals(client: TxClient, workspaceId: string, campaignId: string | null = null): Promise<ApprovalRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT d.id, d.workspace_id, d.person_id, d.channel, d.purpose, d.body, d.evidence_refs, d.status, d.blocked_reason, d.approved_by, d.handed_over_at, d.created_at, d.simulated, " +
          "p.display_name, p.status AS person_status FROM drafts d JOIN people p ON p.id = d.person_id AND p.workspace_id = d.workspace_id " +
          `WHERE d.workspace_id = $1::uuid AND d.status = ANY($2::text[]) ${deskCampaignCondition(4)} ORDER BY d.created_at DESC, d.id DESC LIMIT $3`,
        [workspaceId, ["waiting", "approved", "blocked"], APPROVALS_LIMIT, campaignId],
      ),
    ).map(toApproval),
  );
}

/** The Approval Desk lists at most this many drafts that left it (handed over or skipped). */
export const CLOSED_LIMIT = 20;

/**
 * CR1-R32.2, CR1-R32.4: the drafts that left the desk, for the outcome strip and the outcome log card. Hand-overs still waiting
 * for an Outcome come first, then the rest by their latest step (Outcome, hand-over, creation), newest first. A won Outcome
 * carries the value the user confirmed: the closed value of the person's deal it won, which recordOutcome closed at the same
 * time it recorded the Outcome (outcome_at = closed_at).
 */
export async function loadClosedDrafts(client: TxClient, workspaceId: string, limit = CLOSED_LIMIT): Promise<ClosedDraftRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT d.id, d.workspace_id, d.person_id, d.channel, d.purpose, d.body, d.evidence_refs, d.status, d.blocked_reason, d.approved_by, d.handed_over_at, d.created_at, d.simulated, " +
          "d.outcome, d.outcome_at, p.display_name, p.status AS person_status, " +
          "CASE WHEN d.outcome = 'won' THEN (SELECT o.closed_value_minor FROM opportunities o WHERE o.workspace_id = d.workspace_id AND o.person_id = d.person_id AND o.stage = 'won' " +
          "ORDER BY (o.closed_at = d.outcome_at) DESC, o.closed_at DESC NULLS LAST, o.id DESC LIMIT 1) END AS won_value_minor " +
          "FROM drafts d JOIN people p ON p.id = d.person_id AND p.workspace_id = d.workspace_id " +
          "WHERE d.workspace_id = $1::uuid AND d.status = ANY($2::text[]) " +
          "ORDER BY (d.status = 'handed_over' AND d.outcome IS NULL) DESC, COALESCE(d.outcome_at, d.handed_over_at, d.created_at) DESC, d.id DESC LIMIT $3",
        [workspaceId, ["handed_over", "skipped"], limit],
      ),
    ).map(toClosedDraft),
  );
}

export function toClosedDraft(r: Row): ClosedDraftRecord {
  return {
    ...toApproval(r),
    outcome: isOutcome(r.outcome) ? r.outcome : null,
    outcomeAt: r.outcome_at == null ? null : iso(r.outcome_at),
    wonValueMinor: r.won_value_minor == null ? null : Number(r.won_value_minor),
  };
}

/** True when the Workspace is in Sandbox_Mode (a Demo_Copy): its hand-overs are labelled Simulated. */
export async function workspaceSandbox(client: TxClient, workspaceId: string): Promise<boolean> {
  return withWorkspace(client, workspaceId, async (tx) => rowsOf(await tx.query("SELECT sandbox FROM workspaces WHERE id = $1::uuid", [workspaceId]))[0]?.sandbox === true);
}
