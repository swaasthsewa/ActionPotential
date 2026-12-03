// Postgres reads and the one write of the /admin Plan and usage tab (CR-01 task 65.2; CR1-R59.1, CR1-R59.2, CR1-R56.4,
// CR1-R51.3). Every call is one workspace transaction on the createPgTx client (CR1-R1), role ap_app, forced RLS.
//   loadPlanUsage       the plan version in use (workspace_plans), the figure of each limited key now (the same `level` the
//                       limit checks and the 80% notices use), this month's counters with their overage, this month's service
//                       charges (workspace_charges, price as copied), the workspace's plan requests, and the published plans an
//                       owner may ask for (published_plans, without the Demo plan). The month is the workspace's UTC month
//                       (the Clock with its clock_offset_days), as the counters count it.
//   createPlanRequest   "Request a plan change": one plan_requests row and its masked audit row in the same transaction. One
//                       open request per workspace at a time, checked under a transaction-scoped advisory lock per workspace,
//                       so two posts cannot both pass. The requested code must be a published plan (not the Demo plan). A demo
//                       copy cannot ask. The audit row keeps the requested code and whether there was a message, never the
//                       message itself.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { recordAudit } from "../platform/audit/index.ts";
import { now as clockNow, type WorkspaceContext } from "../platform/clock/index.ts";
import { KEY_CLASS, limitFor, monthOf, type LimitKey } from "../platform/limits/index.ts";
import { currentPlan, level, monthUsage, type UsageRecord, type WorkspacePlan } from "../platform/limits/pg-store.ts";
import type { ChargeKind, PlanRequestStatus } from "../ops/pg-store.ts";

export interface OwnerCharge {
  code: string;
  name: string;
  kind: ChargeKind;
  unitPriceInr: number;
  quantity: number;
  addedAt: Date;
}

export interface OwnerPlanRequest {
  id: string;
  requestedPlanCode: string;
  message: string | null;
  status: PlanRequestStatus;
  operatorNote: string | null;
  createdAt: Date;
  closedAt: Date | null;
}

export interface RequestablePlan {
  code: string;
  name: string;
  version: number;
  priceMonthlyInr: number | null;
  /** Whole rupees a year excluding GST, or null (CR2-R16.1: shown next to the monthly price). */
  priceYearlyInr: number | null;
}

export interface PlanUsageRecord {
  plan: WorkspacePlan | null;
  /** The figure each limited key is compared on now (minute and per-file keys have none). */
  levels: Partial<Record<LimitKey, number>>;
  /** This month's counters (value and overage), for the overage past a soft limit. */
  counters: Partial<Record<LimitKey, UsageRecord>>;
  charges: OwnerCharge[];
  requests: OwnerPlanRequest[];
  published: RequestablePlan[];
  /** The workspace's now; month is its UTC month, YYYY-MM. */
  now: Date;
  month: string;
  timeZone: string;
  demo: boolean;
}

export type PlanRequestResult = { ok: true; id: string } | { ok: false; code: "open_exists" | "bad_plan" | "demo" };

/** The Demo plan is for demo copies only; an owner cannot ask for it. */
export const DEMO_PLAN_CODE = "demo";
/** How many requests the tab lists, newest first. */
export const REQUESTS_SHOWN = 20;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const num = (v: unknown): number => Number(v ?? 0);
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const STATUSES: readonly PlanRequestStatus[] = ["open", "done", "declined"];
const KINDS: readonly ChargeKind[] = ["one_time", "monthly", "per_event"];

async function contextOf(tx: TxClient, ws: string): Promise<{ ctx: WorkspaceContext; timeZone: string; demo: boolean }> {
  const w = rowsOf(await tx.query("SELECT timezone, clock_offset_days, demo_expires_at IS NOT NULL AS demo FROM workspaces WHERE id = $1::uuid", [ws]))[0];
  return {
    ctx: { workspaceId: ws, clockOffsetDays: Number(w?.clock_offset_days ?? 0) },
    timeZone: typeof w?.timezone === "string" ? w.timezone : "UTC",
    demo: w?.demo === true,
  };
}

const PUBLISHED_SQL = "SELECT code, name, version, price_monthly_inr, price_yearly_inr FROM published_plans WHERE code <> $1 ORDER BY display_order, code";

export function loadPlanUsage(client: TxClient, ws: string, system?: () => Date): Promise<PlanUsageRecord> {
  return withWorkspace(client, ws, async (tx) => {
    const { ctx, timeZone, demo } = await contextOf(tx, ws);
    const at = clockNow(ctx, system);
    const month = monthOf(at);
    const plan = await currentPlan(tx, ws);
    const levels: Partial<Record<LimitKey, number>> = {};
    for (const key of Object.keys(plan?.limits ?? {}) as LimitKey[]) {
      const cls = KEY_CLASS[key];
      if (cls === "minute" || cls === "per_action" || !limitFor(plan?.limits, key)) continue;
      levels[key] = await level(tx, ws, key, at);
    }
    const counters = await monthUsage(tx, ws, month);
    const charges = rowsOf(
      await tx.query(
        "SELECT code, name, kind, unit_price_inr, quantity, added_at FROM workspace_charges WHERE workspace_id = $1::uuid " +
          "AND added_at >= ($2::date)::timestamp AT TIME ZONE 'UTC' AND added_at < (($2::date) + interval '1 month') AT TIME ZONE 'UTC' ORDER BY added_at, id",
        [ws, `${month}-01`],
      ),
    ).map(
      (r): OwnerCharge => ({
        code: String(r.code),
        name: String(r.name),
        kind: KINDS.includes(r.kind as ChargeKind) ? (r.kind as ChargeKind) : "one_time",
        unitPriceInr: num(r.unit_price_inr),
        quantity: num(r.quantity),
        addedAt: date(r.added_at),
      }),
    );
    const requests = rowsOf(
      await tx.query(
        "SELECT id, requested_plan_code, message, status, operator_note, created_at, closed_at FROM plan_requests WHERE workspace_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT $2",
        [ws, REQUESTS_SHOWN],
      ),
    ).map(
      (r): OwnerPlanRequest => ({
        id: String(r.id),
        requestedPlanCode: String(r.requested_plan_code),
        message: textOrNull(r.message),
        status: STATUSES.includes(r.status as PlanRequestStatus) ? (r.status as PlanRequestStatus) : "open",
        operatorNote: textOrNull(r.operator_note),
        createdAt: date(r.created_at),
        closedAt: r.closed_at === null || r.closed_at === undefined ? null : date(r.closed_at),
      }),
    );
    const published = rowsOf(await tx.query(PUBLISHED_SQL, [DEMO_PLAN_CODE])).map(
      (r): RequestablePlan => ({
        code: String(r.code),
        name: String(r.name),
        version: num(r.version),
        priceMonthlyInr: r.price_monthly_inr === null || r.price_monthly_inr === undefined ? null : num(r.price_monthly_inr),
        priceYearlyInr: r.price_yearly_inr === null || r.price_yearly_inr === undefined ? null : num(r.price_yearly_inr),
      }),
    );
    return { plan, levels, counters, charges, requests, published, now: at, month, timeZone, demo };
  });
}

/** `message` is already checked (null or 1 to 500 characters) by the route's view (src/views/admin-plan.ts). */
export function createPlanRequest(client: TxClient, ws: string, actorMemberId: string, input: { code: string; message: string | null }): Promise<PlanRequestResult> {
  return withWorkspace(client, ws, async (tx): Promise<PlanRequestResult> => {
    const { ctx, demo } = await contextOf(tx, ws);
    if (demo) return { ok: false, code: "demo" };
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('plan_request_open:' || $1::uuid::text, 0))", [ws]);
    const open = rowsOf(await tx.query("SELECT 1 FROM plan_requests WHERE workspace_id = $1::uuid AND status = 'open' LIMIT 1", [ws]));
    if (open.length > 0) return { ok: false, code: "open_exists" };
    const plan = rowsOf(await tx.query("SELECT code FROM published_plans WHERE code = $1 AND code <> $2 LIMIT 1", [input.code, DEMO_PLAN_CODE]));
    if (plan.length === 0) return { ok: false, code: "bad_plan" };
    const id = rowsOf(
      await tx.query("INSERT INTO plan_requests (workspace_id, requested_plan_code, message, requested_by) VALUES ($1::uuid, $2, $3, $4::uuid) RETURNING id", [
        ws,
        input.code,
        input.message,
        actorMemberId,
      ]),
    )[0]?.id;
    if (typeof id !== "string") throw new Error("the plan request insert returned no row");
    await recordAudit(tx, ctx, {
      actor: actorMemberId,
      action: "plan_request.create",
      entity: "plan_request",
      entityId: id,
      after: { requested_plan_code: input.code, status: "open", message: input.message !== null },
    });
    return { ok: true, id };
  });
}

export interface PlanUsageStore {
  load(ws: string): Promise<PlanUsageRecord>;
  request(ws: string, actorMemberId: string, input: { code: string; message: string | null }): Promise<PlanRequestResult>;
}

export const createPgPlanUsageStore = (client: TxClient): PlanUsageStore => ({
  load: (ws) => loadPlanUsage(client, ws),
  request: (ws, actor, input) => createPlanRequest(client, ws, actor, input),
});
