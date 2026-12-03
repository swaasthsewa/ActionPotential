// Postgres store for pipeline stages (CR1-R31.1, CR1-R31.4, CR1-P3). Column names follow migrations 0003 and 0022.
// moveStage is one workspace transaction: it locks the deal, applies the stage rule (board.ts), asks the Consent_Gate for a
// follow-up basis, then writes the stage, one opportunity_stage_history row and one masked audit row. A refusal writes nothing;
// a throw rolls all three back. Build `client` with createPgTx (src/web-data.ts workspaceTx), so the gate's reads and every
// write share one connection and one transaction; a plain autocommitting client cannot keep them together.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { recordAudit } from "../../platform/audit/index.ts";
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import { createConsentGate, type ConsentGate } from "../consent/gate/index.ts";
import { createPgConsentStore } from "../consent/ledger/pg-store.ts";
import { isClosedStage, isDealStage, moveRefusal, type DealStage, type MoveRefusal } from "./board.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const countOf = (r: unknown): number => Number((r as { rowCount?: number | null })?.rowCount ?? 0);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v == null ? null : iso(v));
const numOrNull = (v: unknown): number | null => (v == null ? null : Number(v));
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One deal (opportunities row) with its person, as the board and the stage writers read it. */
export interface DealRecord {
  id: string;
  personId: string;
  personName: string;
  personStatus: "active" | "withdrawn" | "erased";
  stage: DealStage;
  /** The quoted value in paise (opportunities.value_minor), or null. */
  valueMinor: number | null;
  /** The confirmed value of a won deal in paise, or null. */
  closedValueMinor: number | null;
  lostReason: string | null;
  closedAt: string | null;
  lastActivityAt: string | null;
}

const DEAL_COLS =
  "o.id, o.person_id, p.display_name, p.status AS person_status, o.stage, o.value_minor, o.closed_value_minor, o.lost_reason, o.closed_at, o.last_activity_at";

const toDeal = (r: Row): DealRecord | null => {
  if (!isDealStage(r.stage)) return null;
  return {
    id: String(r.id),
    personId: String(r.person_id),
    personName: String(r.display_name ?? ""),
    personStatus: r.person_status === "withdrawn" || r.person_status === "erased" ? r.person_status : "active",
    stage: r.stage,
    valueMinor: numOrNull(r.value_minor),
    closedValueMinor: numOrNull(r.closed_value_minor),
    lostReason: r.lost_reason == null ? null : String(r.lost_reason),
    closedAt: isoOrNull(r.closed_at),
    lastActivityAt: isoOrNull(r.last_activity_at),
  };
};

/** Reads one deal and locks its row until the transaction ends. Call inside withWorkspace. */
export async function lockDeal(tx: TxClient, workspaceId: string, opportunityId: string): Promise<DealRecord | null> {
  if (!UUID.test(opportunityId)) return null;
  const r = rowsOf(
    await tx.query(
      `SELECT ${DEAL_COLS} FROM opportunities o JOIN people p ON p.id = o.person_id AND p.workspace_id = o.workspace_id ` +
        "WHERE o.workspace_id = $1::uuid AND o.id = $2::uuid FOR UPDATE OF o",
      [workspaceId, opportunityId],
    ),
  )[0];
  return r ? toDeal(r) : null;
}

/** Every deal in the Workspace, open and closed, oldest first (at most DEALS_LIMIT). For the board loader. */
export const DEALS_LIMIT = 500;
export async function listDeals(client: TxClient, workspaceId: string): Promise<DealRecord[]> {
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        `SELECT ${DEAL_COLS} FROM opportunities o JOIN people p ON p.id = o.person_id AND p.workspace_id = o.workspace_id ` +
          "WHERE o.workspace_id = $1::uuid ORDER BY o.created_at, o.id LIMIT $2::int",
        [workspaceId, DEALS_LIMIT],
      ),
    )
      .map(toDeal)
      .filter((d): d is DealRecord => d !== null),
  );
}

export interface StageHistoryRecord {
  fromStage: DealStage;
  toStage: DealStage;
  byActor: string;
  at: string;
}

/** The stage changes of one deal, oldest first. */
export async function stageHistory(client: TxClient, workspaceId: string, opportunityId: string): Promise<StageHistoryRecord[]> {
  if (!UUID.test(opportunityId)) return [];
  return withWorkspace(client, workspaceId, async (tx) =>
    rowsOf(
      await tx.query(
        "SELECT from_stage, to_stage, by_actor, at FROM opportunity_stage_history WHERE workspace_id = $1::uuid AND opportunity_id = $2::uuid ORDER BY at, id",
        [workspaceId, opportunityId],
      ),
    ).map((r) => ({ fromStage: r.from_stage as DealStage, toStage: r.to_stage as DealStage, byActor: String(r.by_actor), at: iso(r.at) })),
  );
}

export interface StageChange {
  from: DealStage;
  to: DealStage;
  at: Date;
  /** Who made the change: the member id. */
  actor: string;
  /** Paise. Stored only when `to` is won. */
  closedValueMinor?: number | null;
  /** Stored only when `to` is lost. */
  lostReason?: string | null;
}

/**
 * Writes the stage and its history row, and nothing else: the caller writes the one audit row of the whole action (a move or an
 * Outcome). Closing sets closed_at (and the value or the reason); reopening clears all three, as migration 0022 requires.
 * Call inside withWorkspace with the deal locked (lockDeal).
 */
export async function applyStageChange(tx: TxClient, workspaceId: string, opportunityId: string, c: StageChange): Promise<void> {
  const at = c.at.toISOString();
  const r = await tx.query(
    "UPDATE opportunities SET stage = $3, closed_at = $4::timestamptz, closed_value_minor = $5::bigint, lost_reason = $6 " +
      "WHERE id = $1::uuid AND workspace_id = $2::uuid AND stage = $7",
    [opportunityId, workspaceId, c.to, isClosedStage(c.to) ? at : null, c.to === "won" ? (c.closedValueMinor ?? null) : null, c.to === "lost" ? (c.lostReason ?? null) : null, c.from],
  );
  if (countOf(r) !== 1) throw new Error("the deal changed while its stage was being written");
  await tx.query(
    "INSERT INTO opportunity_stage_history (workspace_id, opportunity_id, from_stage, to_stage, by_actor, at) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::timestamptz)",
    [workspaceId, opportunityId, c.from, c.to, c.actor, at],
  );
}

const FOLLOW_UP_CHANNELS = ["whatsapp", "email"] as const;

/**
 * A valid basis to work the deal: the person is active and the Consent_Gate allows a follow_up Draft on WhatsApp or email (the
 * rule the Today and pipeline facts use). Any error is a refusal.
 */
export async function hasFollowUpBasis(gate: Pick<ConsentGate, "allow">, ctx: WorkspaceContext, deal: Pick<DealRecord, "personId" | "personStatus">): Promise<boolean> {
  if (deal.personStatus !== "active") return false;
  for (const channel of FOLLOW_UP_CHANNELS) {
    const d = await gate.allow({ personId: deal.personId, purpose: "follow_up", channel }, ctx).catch(() => ({ allowed: false }));
    if (d.allowed) return true;
  }
  return false;
}

export type MoveResult =
  | { ok: true; opportunityId: string; personId: string; personName: string; from: DealStage; to: DealStage }
  | { ok: false; code: MoveRefusal };

export interface MoveOptions {
  /** System time, injectable for tests; the Clock adds the workspace offset. */
  system?: () => Date;
  /** Defaults to the Consent_Gate on this transaction's ledger reads. */
  gate?: Pick<ConsentGate, "allow">;
}

/**
 * CR1-R31.4: moves a deal to a stored stage. Refuses with a fixed MOVE_REFUSALS code when the deal is not in this Workspace,
 * the stage rule forbids the move, or there is no valid follow-up basis. Moving to won keeps the quoted value as the closed
 * value; an Outcome (recordOutcome) records the value the user confirms instead.
 */
export async function moveStage(client: TxClient, ctx: WorkspaceContext, opportunityId: string, to: DealStage, actor: string, opts: MoveOptions = {}): Promise<MoveResult> {
  const refuse = (code: MoveRefusal): MoveResult => ({ ok: false, code });
  if (!isDealStage(to)) return refuse("bad_stage");
  if (!UUID.test(opportunityId)) return refuse("not_found");
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx) => {
    const deal = await lockDeal(tx, ws, opportunityId);
    if (!deal) return refuse("not_found");
    const rule = moveRefusal(deal.stage, to);
    if (rule) return refuse(rule);
    const gate = opts.gate ?? createConsentGate({ store: createPgConsentStore(tx) });
    if (!(await hasFollowUpBasis(gate, ctx, deal))) return refuse("no_basis");
    const closedValueMinor = to === "won" ? deal.valueMinor : null;
    await applyStageChange(tx, ws, deal.id, { from: deal.stage, to, at: now(ctx, opts.system), actor, closedValueMinor });
    await recordAudit(
      tx,
      ctx,
      {
        actor,
        action: "opportunity.move",
        entity: "opportunity",
        entityId: deal.id,
        before: { stage: deal.stage },
        after: { stage: to, person: deal.personId, closedValueMinor },
      },
      opts.system,
    );
    return { ok: true, opportunityId: deal.id, personId: deal.personId, personName: deal.personName, from: deal.stage, to };
  });
}

export type DealValueResult = { ok: true; opportunityId: string; personId: string; changed: boolean } | { ok: false; code: "not_found" | "closed" };

/**
 * CR2-R20.4 (W2-C5, "Edit deal value" on the person page): sets an open deal's quoted value (paise, or null to clear it) in
 * one workspace transaction with one audit row `opportunity.value_change` (the old and new value; amounts are not personal
 * data). A won or lost deal keeps its value: its closed value is the record of what was agreed. The same value writes nothing.
 */
export async function setDealValue(client: TxClient, ctx: WorkspaceContext, opportunityId: string, valueMinor: number | null, actor: string, opts: { system?: () => Date } = {}): Promise<DealValueResult> {
  if (!UUID.test(opportunityId)) return { ok: false, code: "not_found" };
  if (valueMinor !== null && (!Number.isSafeInteger(valueMinor) || valueMinor < 0)) throw new RangeError("a deal value is a whole number of paise");
  const ws = ctx.workspaceId;
  return withWorkspace(client, ws, async (tx) => {
    const deal = await lockDeal(tx, ws, opportunityId);
    if (!deal) return { ok: false, code: "not_found" };
    if (isClosedStage(deal.stage)) return { ok: false, code: "closed" };
    if (deal.valueMinor === valueMinor) return { ok: true, opportunityId: deal.id, personId: deal.personId, changed: false };
    const at = now(ctx, opts.system).toISOString();
    await tx.query("UPDATE opportunities SET value_minor = $3::bigint, currency = 'INR', last_activity_at = $4::timestamptz WHERE id = $1::uuid AND workspace_id = $2::uuid", [deal.id, ws, valueMinor, at]);
    await recordAudit(
      tx,
      ctx,
      { actor, action: "opportunity.value_change", entity: "opportunity", entityId: deal.id, before: { valueMinor: deal.valueMinor }, after: { valueMinor, person: deal.personId } },
      opts.system,
    );
    return { ok: true, opportunityId: deal.id, personId: deal.personId, changed: true };
  });
}

/** The person's open deal the person page edits: the one with the latest activity (then the newest). Null when none is open. */
export async function openDealOf(client: TxClient, ws: string, personId: string): Promise<{ id: string; stage: DealStage; valueMinor: number | null } | null> {
  if (!UUID.test(personId)) return null;
  return withWorkspace(client, ws, async (tx) => {
    const r = rowsOf(
      await tx.query(
        "SELECT id, stage, value_minor FROM opportunities WHERE workspace_id = $1::uuid AND person_id = $2::uuid AND stage NOT IN ('won', 'lost') " +
          "ORDER BY last_activity_at DESC NULLS LAST, created_at DESC, id DESC LIMIT 1",
        [ws, personId],
      ),
    )[0];
    if (!r || !isDealStage(r.stage)) return null;
    return { id: String(r.id), stage: r.stage, valueMinor: numOrNull(r.value_minor) };
  });
}
