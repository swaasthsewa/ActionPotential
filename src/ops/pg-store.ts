// Postgres reads of the operator console (CR1-R53.6, CR1-R54.1 to CR1-R54.4, CR1-R54.6, CR1-P9). `client` is connected as
// ap_ops (OPS_DATABASE_URL; tests use SET ROLE ap_ops). ap_ops has no grant on any workspace table, so every cross-workspace
// figure comes from the ops_ definer functions of migration 0035, which return aggregates and workspace-level fields only.
// The heartbeats are read straight from process_heartbeats, and the Operator audit tab (CR1-R54.7) reads ops_audit with the
// operators' emails, all platform tables ap_ops may SELECT. Each call is one autocommitted statement.
//
// Phase M (migration 0036; CR1-R55.1, CR1-R55.2, CR1-R55.4, CR1-R57.1, CR1-R58.1, CR1-R58.3, CR1-R59.2, CR1-P12):
//   * Workspace writes (assign a plan, add a service charge, close a plan request) go through the ops_ definer functions, one
//     statement each; the function writes its own ops_audit row. A refusal comes back as { ok: false, reason } from the
//     function's HINT code.
//   * The plan catalogue, service charges and unit costs are platform tables ap_ops may SELECT, INSERT and UPDATE. Each write
//     here is one transaction on its own connection (`connect`) with exactly one ops_audit row, before and after values
//     included. Published plan versions are immutable in the database (plans_version_guard, plan_limits_draft_only): an edit
//     of a published plan is createDraftVersion, then editDraft and publishPlan. Unit costs are entered, never edited: a new
//     rate is a new row with a later effective date.
import type { TxClient } from "../platform/tenancy/index.ts";
import { PROCESSES, type ProcessName } from "../platform/heartbeat/index.ts";
import { isLimitKey, isLimitMode, parsePlanLimits, type LimitKey, type PlanLimits } from "../platform/limits/index.ts";
import { inOpsTransaction, type OpsPool } from "./auth-store.ts";
import { GO_LIVE_REASON_MAX, type GoLiveFacts } from "./go-live.ts";

/** The keys ops_usage returns for every workspace, sorted (migration 0035 says what each counts). */
export const OPS_USAGE_KEYS = ["ai_calls_month", "ai_tokens_month", "captures_month", "events", "imports_month", "mcp_keys", "members"] as const;
export type OpsUsageKey = (typeof OPS_USAGE_KEYS)[number];

export interface OpsWorkspaceSummary {
  id: string;
  name: string;
  /** The plan version in use (workspace_plans); all three null while the workspace has no plan. */
  planCode: string | null;
  planVersion: number | null;
  /** Whole rupees excluding GST; also null for a plan with no price (Demo, Custom). */
  priceMonthlyInr: number | null;
  memberCount: number;
  createdAt: Date;
  sandbox: boolean;
  /** A Demo_Copy (it has an expiry). */
  demo: boolean;
}

export interface OpsUsageRow {
  workspaceId: string;
  key: OpsUsageKey;
  value: number;
}

export interface OpsAiUsageRow {
  workspaceId: string;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface OpsStorageRow {
  workspaceId: string;
  bytes: number;
}

export interface OpsJobStat {
  /** The job queue. */
  kind: string;
  state: "queued" | "running" | "done" | "failed";
  count: number;
  /** Seconds since the oldest job of this kind and state was created. */
  oldestAgeSeconds: number;
  /** For the failed state: failures of the last 24 hours by error code. Empty otherwise. */
  failures24h: Record<string, number>;
}

export interface OpsDemoStats {
  count: number;
  /** Seconds since the oldest Demo_Copy was made; null when there is none. */
  oldestAgeSeconds: number | null;
  bytes: number;
}

export interface OpsHeartbeat {
  process: ProcessName;
  instance: string;
  startedAt: Date;
  at: Date;
  commit: string;
}

/** One ops_audit row with the operator's email (operators are not workspace people; CR1-R54.7). */
export interface OpsAuditRow {
  id: string;
  operatorId: string;
  operatorEmail: string;
  action: string;
  targetKind: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  at: Date;
}

export interface OpsAuditQuery {
  operatorId: string | null;
  /** One action code, for example demo_purge_queued. */
  action: string | null;
  /** UTC days YYYY-MM-DD, both included. */
  from: string | null;
  to: string | null;
  limit: number;
  offset: number;
}

// ─── Phase M types ───

/**
 * Why an operator write was refused. From the definer functions (their HINT): not_operator, no_workspace, no_plan,
 * not_published, same_plan, no_charge, bad_quantity, bad_note, bad_status, no_request, not_open; and from ops_set_live
 * (migration 0040) bad_reason, demo_copy, already_live, already_sandbox, checks_open. From the catalogue writes:
 * not_operator, invalid (a field out of range), no_plan, no_charge, not_draft (the version is not a draft), draft_exists (the
 * code has a draft already), duplicate (the code, or the unit cost's key, model and date, is taken), no_price (a charge is
 * published with its price), retired.
 */
export const OPS_REFUSALS = [
  "not_operator", "no_workspace", "no_plan", "not_published", "same_plan", "no_charge", "bad_quantity", "bad_note", "bad_status",
  "no_request", "not_open", "invalid", "not_draft", "draft_exists", "duplicate", "no_price", "retired",
  // ops_set_live (migration 0040, CR2-R30.1).
  "bad_reason", "demo_copy", "already_live", "already_sandbox", "checks_open",
] as const;
export type OpsRefusal = (typeof OPS_REFUSALS)[number];
export type OpsResult<T> = { ok: true; value: T } | { ok: false; reason: OpsRefusal };

export type PlanState = "draft" | "published" | "retired";
export type ChargeKind = "one_time" | "monthly" | "per_event";
export type PlanRequestStatus = "open" | "done" | "declined";

/** One version of a plan, with its limits (the Plans and pricing tab). */
export interface OpsPlanVersion {
  id: string;
  code: string;
  version: number;
  name: string;
  description: string;
  priceMonthlyInr: number | null;
  priceYearlyInr: number | null;
  features: string[];
  displayOrder: number;
  state: PlanState;
  createdAt: Date;
  limits: PlanLimits;
}

/** The fields an operator sets on a plan version (CR1-R55.1). Prices are whole rupees excluding GST; null for no price. */
export interface PlanFields {
  name: string;
  description: string;
  priceMonthlyInr: number | null;
  priceYearlyInr: number | null;
  features: string[];
  displayOrder: number;
}
export interface NewPlan extends PlanFields {
  code: string;
  limits: PlanLimits;
}
/** A draft edit: the fields given replace the draft's, and each limit given is set (a limit is never removed). */
export type PlanEdit = Partial<PlanFields> & { limits?: PlanLimits };

export interface OpsServiceCharge {
  id: string;
  code: string;
  name: string;
  description: string;
  kind: ChargeKind;
  /** Whole rupees excluding GST; null only while a draft. */
  priceInr: number | null;
  state: PlanState;
  createdAt: Date;
}
export interface NewCharge {
  code: string;
  name: string;
  description: string;
  kind: ChargeKind;
  priceInr: number | null;
}
export type ChargeEdit = Partial<Omit<NewCharge, "code">>;

/** The unit cost keys of migration 0036 (CR1-R57.1). The AI rates are per model id; fixed_monthly carries its sharing rule. */
export const UNIT_COST_KEYS = ["ai_input_per_1k_tokens", "ai_output_per_1k_tokens", "storage_per_gb_month", "fixed_monthly"] as const;
export type UnitCostKey = (typeof UNIT_COST_KEYS)[number];
export type CostSharing = "even" | "usage";

export interface OpsUnitCost {
  id: string;
  key: UnitCostKey;
  /** The model id for the AI rates, otherwise null. */
  model: string | null;
  /** Rupees, up to 4 decimal places. */
  valueInr: number;
  /** YYYY-MM-DD: the rate applies from this day (UTC) until a later row for the same key and model. */
  effectiveFrom: string;
  /** For fixed_monthly: shared evenly per active workspace, or by usage share. Otherwise null. */
  sharing: CostSharing | null;
  createdAt: Date;
}
export interface NewUnitCost {
  key: UnitCostKey;
  model: string | null;
  valueInr: number;
  effectiveFrom: string;
  sharing: CostSharing | null;
}

/** A plan change request (CR1-R59.2), with the workspace's name and no person field. */
export interface OpsPlanRequest {
  id: string;
  workspaceId: string;
  workspaceName: string;
  requestedPlanCode: string;
  message: string | null;
  status: PlanRequestStatus;
  operatorNote: string | null;
  createdAt: Date;
  closedAt: Date | null;
}

/** A service charge added to a workspace, with the price copied when it was added (CR1-R58.3). */
export interface OpsWorkspaceCharge {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  kind: ChargeKind;
  quantity: number;
  unitPriceInr: number;
  totalInr: number;
  addedAt: Date;
}

/** One usage_counters row (CR1-R56.2): the count and, for the statement, the overage past a soft limit. */
export interface OpsUsageCounter {
  workspaceId: string;
  key: LimitKey;
  value: number;
  overage: number;
}

/** ops_go_live_facts() (migration 0040): what the Go live checks need, and nothing about a person. */
export interface OpsGoLiveFacts extends GoLiveFacts {
  workspaceId: string;
}

export interface OpsStore {
  workspaceSummary(): Promise<OpsWorkspaceSummary[]>;
  /** `month` is YYYY-MM (UTC). */
  usage(month: string): Promise<OpsUsageRow[]>;
  /** UTC days `from` to `to` inclusive, YYYY-MM-DD, at most 367 days. */
  aiUsage(from: string, to: string): Promise<OpsAiUsageRow[]>;
  storageBytes(): Promise<OpsStorageRow[]>;
  jobStats(): Promise<OpsJobStat[]>;
  demoStats(): Promise<OpsDemoStats>;
  /** The heartbeat rows seen since `since`, newest first (the Health tab: who is up, the commit, the last 24 hours). */
  heartbeats(since: Date): Promise<OpsHeartbeat[]>;
  /** Queues the demo purge job and writes one ops_audit row (CR1-R54.4, CR1-P12). Returns the job id. */
  queueDemoPurge(operatorId: string): Promise<string>;
  /** ops_audit rows newest first, filtered; up to `limit` rows from `offset`, and whether there are more (CR1-R54.7). */
  auditPage(q: OpsAuditQuery): Promise<{ rows: OpsAuditRow[]; hasMore: boolean }>;
  /** The choices of the audit filters: every operator (by email) and every action that has a row. */
  auditChoices(): Promise<{ operators: { id: string; email: string }[]; actions: string[] }>;

  // ─── Phase M: workspace plans, charges and requests (definer functions; each write one ops_audit row) ───

  /** Assigns a published plan version (`plan`: its id, or a code for its newest published version) to a workspace (CR1-R55.4). */
  assignPlan(workspaceId: string, plan: string, operatorId: string): Promise<OpsResult<{ workspacePlanId: string }>>;
  /** Adds a published service charge to a workspace, the price copied now (CR1-R58.3). quantity 1 to 1000; note up to 300 characters. */
  addCharge(workspaceId: string, chargeCode: string, quantity: number, note: string | null, operatorId: string): Promise<OpsResult<{ workspaceChargeId: string }>>;
  /** Closes an open plan request as done or declined, with an optional note up to 1000 characters (CR1-R59.2). */
  closePlanRequest(requestId: string, status: "done" | "declined", note: string | null, operatorId: string): Promise<OpsResult<{ workspaceId: string }>>;
  /** Plan requests, newest first; all of them when status is null. */
  planRequests(status: PlanRequestStatus | null): Promise<OpsPlanRequest[]>;
  /** Service charges added in the UTC month `month` (YYYY-MM), oldest first. */
  workspaceCharges(month: string): Promise<OpsWorkspaceCharge[]>;
  /** The usage_counters rows of the UTC month `month` (YYYY-MM). */
  usageCounters(month: string): Promise<OpsUsageCounter[]>;
  /** Per workspace, the facts of the Go live checks (CR2-R30.1). */
  goLiveFacts(): Promise<OpsGoLiveFacts[]>;
  /**
   * Go live (`live` true) or Return to sandbox, with the operator's reason (1 to 500 characters): one go_live_events row, one
   * ops_audit row and one audit_log row of the workspace (CR2-R30.1, CR1-P12). Returns the go_live_events id.
   */
  setLive(workspaceId: string, live: boolean, reason: string, operatorId: string): Promise<OpsResult<{ eventId: string }>>;

  // ─── Phase M: the catalogue (direct writes on the platform tables; each write one transaction with one ops_audit row) ───

  /** Every plan version with its limits, by display order, code and newest version first. */
  plans(): Promise<OpsPlanVersion[]>;
  /** A new plan: version 1 of a new code, as a draft. */
  createPlan(plan: NewPlan, operatorId: string): Promise<OpsResult<{ id: string }>>;
  /** Editing a published (or retired) plan: a new draft version (the newest version + 1) with its fields and limits (CR1-R55.2). */
  createDraftVersion(planId: string, operatorId: string): Promise<OpsResult<{ id: string; version: number }>>;
  editDraft(planId: string, edit: PlanEdit, operatorId: string): Promise<OpsResult<{ id: string }>>;
  publishPlan(planId: string, operatorId: string): Promise<OpsResult<{ id: string }>>;
  /** Retires a draft or published version. Workspaces on it keep it until another is assigned. */
  retirePlan(planId: string, operatorId: string): Promise<OpsResult<{ id: string }>>;
  /** Sets the display order of every version of each code: the first code gets 0, the next 1, and so on. */
  reorderPlans(codes: string[], operatorId: string): Promise<OpsResult<{ codes: string[] }>>;
  serviceCharges(): Promise<OpsServiceCharge[]>;
  createCharge(charge: NewCharge, operatorId: string): Promise<OpsResult<{ id: string }>>;
  /** Edits a draft or published charge. Charges already added to workspaces keep their copied price. */
  editCharge(chargeId: string, edit: ChargeEdit, operatorId: string): Promise<OpsResult<{ id: string }>>;
  publishCharge(chargeId: string, operatorId: string): Promise<OpsResult<{ id: string }>>;
  retireCharge(chargeId: string, operatorId: string): Promise<OpsResult<{ id: string }>>;
  /** Every unit cost, by key, model and newest effective date first (CR1-R57.1). */
  unitCosts(): Promise<OpsUnitCost[]>;
  addUnitCost(cost: NewUnitCost, operatorId: string): Promise<OpsResult<{ id: string }>>;
}

/** The ops pool: autocommitted statements, and `connect` for the catalogue's transactions (src/ops/ops-db.ts). */
export type OpsStoreClient = Pick<TxClient, "query"> & Partial<Pick<OpsPool, "connect">>;

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];

/** A bigint or numeric column arrives as a string; a count is never fractional or beyond 2^53 here. */
const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) throw new Error("the database returned a number that is not finite");
  return n;
};
const text = (v: unknown): string => String(v ?? "");
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

const ACTION = /^[a-z][a-z0-9_]{1,63}$/;
/** The most audit rows one call returns, and the deepest offset (so a URL cannot ask for a huge scan). */
export const OPS_AUDIT_MAX_LIMIT = 200;
export const OPS_AUDIT_MAX_OFFSET = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isDay(s: string): boolean {
  if (!DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const JOB_STATES: readonly OpsJobStat["state"][] = ["queued", "running", "done", "failed"];
const isUsageKey = (k: string): k is OpsUsageKey => (OPS_USAGE_KEYS as readonly string[]).includes(k);
const isProcess = (p: string): p is ProcessName => (PROCESSES as readonly string[]).includes(p);

function failures(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, n] of Object.entries(v as Record<string, unknown>)) out[k] = num(n);
  return out;
}

// ─── Phase M helpers ───

type Query = (sql: string, params?: unknown[]) => Promise<Row[]>;

const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v));
const dateOrNull = (v: unknown): Date | null => (v === null || v === undefined ? null : date(v));
const ok = <T>(value: T): OpsResult<T> => ({ ok: true, value });
const no = <T>(reason: OpsRefusal): OpsResult<T> => ({ ok: false, reason });

/** Thrown inside a catalogue transaction to roll it back and answer with a refusal. */
class Refused extends Error {
  readonly reason: OpsRefusal;
  constructor(reason: OpsRefusal) {
    super(reason);
    this.reason = reason;
  }
}

const isRefusal = (h: unknown): h is OpsRefusal => typeof h === "string" && (OPS_REFUSALS as readonly string[]).includes(h);

/** A definer function's refusal (its HINT), or null for any other error, which is rethrown. */
function refusalOf(e: unknown): OpsRefusal | null {
  const hint = (e as { hint?: unknown } | null)?.hint;
  return isRefusal(hint) ? hint : null;
}

/** A constraint error of a catalogue write, mapped to a refusal: the one-draft index, a taken key, or a failed check. */
function constraintRefusal(e: unknown): OpsRefusal | null {
  const err = e as { code?: unknown; constraint?: unknown } | null;
  if (err?.code === "23505") return err.constraint === "plans_one_draft_per_code" ? "draft_exists" : "duplicate";
  if (err?.code === "23514") return "invalid";
  return null;
}

const CODE = /^[a-z][a-z0-9_]{1,31}$/;
const INT_MAX = 2_147_483_647;
const PLAN_STATES: readonly PlanState[] = ["draft", "published", "retired"];
const CHARGE_KINDS: readonly ChargeKind[] = ["one_time", "monthly", "per_event"];
const REQUEST_STATUSES: readonly PlanRequestStatus[] = ["open", "done", "declined"];
/** The most feature lines a plan shows, and the longest line. The database checks only that each is text. */
export const PLAN_MAX_FEATURES = 12;
export const PLAN_FEATURE_MAX_CHARS = 120;

const checkUuid = (id: string, what: string): string => {
  if (!UUID.test(id)) throw new TypeError(`the ${what} id must be a UUID`);
  return id;
};
const checkMonth = (month: string): string => {
  if (!MONTH.test(month)) throw new Error("the month must be YYYY-MM");
  return `${month}-01`;
};

const textIn = (v: unknown, min: number, max: number): boolean => typeof v === "string" && v.trim() === v && v.length >= min && v.length <= max;
const price = (v: unknown): boolean => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= INT_MAX);
const order = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && Math.abs(v) <= INT_MAX;
const features = (v: unknown): boolean =>
  Array.isArray(v) && v.length <= PLAN_MAX_FEATURES && v.every((f) => textIn(f, 1, PLAN_FEATURE_MAX_CHARS));
function limitsValid(v: unknown): v is PlanLimits {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  return Object.entries(v as Record<string, unknown>).every(([k, l]) => {
    const { value, mode } = (l ?? {}) as { value?: unknown; mode?: unknown };
    return isLimitKey(k) && typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && isLimitMode(mode);
  });
}
function planFieldsValid(f: Partial<PlanFields>): boolean {
  return (
    (f.name === undefined || textIn(f.name, 1, 60)) &&
    (f.description === undefined || textIn(f.description, 0, 200)) &&
    (f.priceMonthlyInr === undefined || price(f.priceMonthlyInr)) &&
    (f.priceYearlyInr === undefined || price(f.priceYearlyInr)) &&
    (f.features === undefined || features(f.features)) &&
    (f.displayOrder === undefined || order(f.displayOrder))
  );
}
function chargeFieldsValid(f: ChargeEdit): boolean {
  return (
    (f.name === undefined || textIn(f.name, 1, 80)) &&
    (f.description === undefined || textIn(f.description, 0, 300)) &&
    (f.kind === undefined || CHARGE_KINDS.includes(f.kind)) &&
    (f.priceInr === undefined || price(f.priceInr))
  );
}
function unitCostValid(c: NewUnitCost): boolean {
  const ai = c.key === "ai_input_per_1k_tokens" || c.key === "ai_output_per_1k_tokens";
  return (
    (UNIT_COST_KEYS as readonly string[]).includes(c.key) &&
    (ai ? textIn(c.model, 1, 200) : c.model === null) &&
    (c.key === "fixed_monthly" ? c.sharing === "even" || c.sharing === "usage" : c.sharing === null) &&
    typeof c.valueInr === "number" &&
    Number.isFinite(c.valueInr) &&
    c.valueInr >= 0 &&
    c.valueInr < 1e10 &&
    Math.abs(Math.round(c.valueInr * 10_000) - c.valueInr * 10_000) < 1e-6 &&
    isDay(c.effectiveFrom)
  );
}

const PLAN_SQL =
  "SELECT p.id, p.code, p.version, p.name, p.description, p.price_monthly_inr, p.price_yearly_inr, p.features, p.display_order, p.state, p.created_at, " +
  "coalesce((SELECT jsonb_object_agg(l.key, jsonb_build_object('value', l.value, 'mode', l.mode)) FROM plan_limits l WHERE l.plan_id = p.id), '{}'::jsonb) AS limits FROM plans p";

function planOf(r: Row): OpsPlanVersion {
  const state = text(r.state) as PlanState;
  return {
    id: text(r.id),
    code: text(r.code),
    version: num(r.version),
    name: text(r.name),
    description: text(r.description),
    priceMonthlyInr: numOrNull(r.price_monthly_inr),
    priceYearlyInr: numOrNull(r.price_yearly_inr),
    features: Array.isArray(r.features) ? r.features.filter((f): f is string => typeof f === "string") : [],
    displayOrder: num(r.display_order),
    state: PLAN_STATES.includes(state) ? state : "retired",
    createdAt: date(r.created_at),
    limits: parsePlanLimits(r.limits),
  };
}

/** What ops_audit keeps of a plan version: every field and limit, no workspace data. */
const planAudit = (p: OpsPlanVersion): Record<string, unknown> => ({
  code: p.code,
  version: p.version,
  name: p.name,
  description: p.description,
  price_monthly_inr: p.priceMonthlyInr,
  price_yearly_inr: p.priceYearlyInr,
  features: p.features,
  display_order: p.displayOrder,
  state: p.state,
  limits: p.limits,
});

const CHARGE_COLUMNS = "id, code, name, description, kind, price_inr, state, created_at";
const CHARGE_SQL = `SELECT ${CHARGE_COLUMNS} FROM service_charges`;

function chargeOf(r: Row): OpsServiceCharge {
  const state = text(r.state) as PlanState;
  const kind = text(r.kind) as ChargeKind;
  return {
    id: text(r.id),
    code: text(r.code),
    name: text(r.name),
    description: text(r.description),
    kind: CHARGE_KINDS.includes(kind) ? kind : "one_time",
    priceInr: numOrNull(r.price_inr),
    state: PLAN_STATES.includes(state) ? state : "retired",
    createdAt: date(r.created_at),
  };
}

const chargeAudit = (c: OpsServiceCharge): Record<string, unknown> => ({ code: c.code, name: c.name, description: c.description, kind: c.kind, price_inr: c.priceInr, state: c.state });

const AUDIT_INSERT = "INSERT INTO ops_audit (operator_id, action, target_kind, target_id, before, after) VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::jsonb)";

async function audit(q: Query, operatorId: string, action: string, kind: string, id: string | null, before: unknown, after: unknown): Promise<void> {
  await q(AUDIT_INSERT, [operatorId, action, kind, id, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after)]);
}

async function activeOperator(q: Query, operatorId: string): Promise<void> {
  const r = (await q("SELECT disabled FROM operators WHERE id = $1::uuid", [operatorId]))[0];
  if (!r || r.disabled !== false) throw new Refused("not_operator");
}

async function lockedPlan(q: Query, planId: string): Promise<OpsPlanVersion> {
  // FOR UPDATE OF p: the row is locked; plan_limits is read in the sub-select.
  const r = (await q(`${PLAN_SQL} WHERE p.id = $1::uuid FOR UPDATE OF p`, [planId]))[0];
  if (!r) throw new Refused("no_plan");
  return planOf(r);
}

async function lockedCharge(q: Query, chargeId: string): Promise<OpsServiceCharge> {
  const r = (await q(`${CHARGE_SQL} WHERE id = $1::uuid FOR UPDATE`, [chargeId]))[0];
  if (!r) throw new Refused("no_charge");
  return chargeOf(r);
}

async function setLimits(q: Query, planId: string, limits: PlanLimits): Promise<void> {
  for (const [key, l] of Object.entries(limits)) {
    if (!l) continue;
    await q(
      "INSERT INTO plan_limits (plan_id, key, value, mode) VALUES ($1::uuid, $2, $3::bigint, $4) ON CONFLICT (plan_id, key) DO UPDATE SET value = EXCLUDED.value, mode = EXCLUDED.mode",
      [planId, key, l.value, l.mode],
    );
  }
}

const readPlan = async (q: Query, planId: string): Promise<OpsPlanVersion> => {
  const r = (await q(`${PLAN_SQL} WHERE p.id = $1::uuid`, [planId]))[0];
  if (!r) throw new Error("the plan version just written was not found");
  return planOf(r);
};

export function createOpsPgStore(client: OpsStoreClient): OpsStore {
  const q = async (sql: string, params?: unknown[]): Promise<Row[]> => rowsOf(await client.query(sql, params));

  /** One definer function call; its HINT refusal becomes the result. */
  const call = async <T>(sql: string, params: unknown[], pick: (r: Row | undefined) => T): Promise<OpsResult<T>> => {
    try {
      return ok(pick((await q(sql, params))[0]));
    } catch (e) {
      const reason = refusalOf(e);
      if (reason) return no(reason);
      throw e;
    }
  };

  /** One catalogue write: a transaction on its own connection, checked operator, one audit row inside `fn`. */
  const write = async <T>(operatorId: string, fn: (q: Query) => Promise<T>): Promise<OpsResult<T>> => {
    checkUuid(operatorId, "operator");
    const connect = client.connect;
    if (!connect) throw new Error("catalogue writes need the ops pool's connect, for one transaction per write");
    try {
      return ok(
        await inOpsTransaction({ connect }, async (tq) => {
          await activeOperator(tq, operatorId);
          return fn(tq);
        }),
      );
    } catch (e) {
      if (e instanceof Refused) return no(e.reason);
      const reason = constraintRefusal(e);
      if (reason) return no(reason);
      throw e;
    }
  };

  return {
    async workspaceSummary() {
      const rows = await q("SELECT id, name, plan_code, plan_version, price_monthly_inr, member_count, created_at, sandbox, demo FROM ops_workspace_summary()");
      return rows.map((r) => ({
        id: text(r.id),
        name: text(r.name),
        planCode: textOrNull(r.plan_code),
        planVersion: numOrNull(r.plan_version),
        priceMonthlyInr: numOrNull(r.price_monthly_inr),
        memberCount: num(r.member_count),
        createdAt: date(r.created_at),
        sandbox: r.sandbox === true,
        demo: r.demo === true,
      }));
    },

    async usage(month) {
      if (!MONTH.test(month)) throw new Error("the month must be YYYY-MM");
      const rows = await q("SELECT workspace_id, key, value FROM ops_usage($1::date)", [`${month}-01`]);
      const out: OpsUsageRow[] = [];
      for (const r of rows) {
        const key = text(r.key);
        if (isUsageKey(key)) out.push({ workspaceId: text(r.workspace_id), key, value: num(r.value) });
      }
      return out;
    },

    async aiUsage(from, to) {
      if (!isDay(from) || !isDay(to)) throw new Error("the days must be YYYY-MM-DD");
      // day::text keeps the UTC day as written; the pg driver would turn a date into a local-time Date.
      const rows = await q(
        "SELECT workspace_id, day::text AS day, purpose, model, input_tokens, output_tokens, calls FROM ops_ai_usage($1::date, $2::date)",
        [from, to],
      );
      return rows.map((r) => ({
        workspaceId: text(r.workspace_id),
        day: text(r.day),
        purpose: text(r.purpose),
        model: text(r.model),
        inputTokens: num(r.input_tokens),
        outputTokens: num(r.output_tokens),
        calls: num(r.calls),
      }));
    },

    async storageBytes() {
      return (await q("SELECT workspace_id, bytes FROM ops_storage_bytes()")).map((r) => ({ workspaceId: text(r.workspace_id), bytes: num(r.bytes) }));
    },

    async jobStats() {
      const rows = await q("SELECT kind, state, count, extract(epoch FROM oldest_age)::float8 AS oldest_age_seconds, failures_24h FROM ops_job_stats()");
      const out: OpsJobStat[] = [];
      for (const r of rows) {
        const state = text(r.state) as OpsJobStat["state"];
        if (!JOB_STATES.includes(state)) continue;
        out.push({ kind: text(r.kind), state, count: num(r.count), oldestAgeSeconds: Math.max(0, num(r.oldest_age_seconds)), failures24h: failures(r.failures_24h) });
      }
      return out;
    },

    async demoStats() {
      const r = (await q("SELECT count, extract(epoch FROM oldest_age)::float8 AS oldest_age_seconds, bytes FROM ops_demo_stats()"))[0] ?? {};
      const age = r.oldest_age_seconds;
      return { count: num(r.count), oldestAgeSeconds: age === null || age === undefined ? null : Math.max(0, num(age)), bytes: num(r.bytes) };
    },

    async heartbeats(since) {
      const rows = await q("SELECT process, instance, started_at, at, commit FROM process_heartbeats WHERE at >= $1::timestamptz ORDER BY at DESC, process, instance", [since.toISOString()]);
      const out: OpsHeartbeat[] = [];
      for (const r of rows) {
        const process = text(r.process);
        if (isProcess(process)) out.push({ process, instance: text(r.instance), startedAt: date(r.started_at), at: date(r.at), commit: text(r.commit) });
      }
      return out;
    },

    async queueDemoPurge(operatorId) {
      if (!UUID.test(operatorId)) throw new Error("the operator id must be a UUID");
      const id = (await q("SELECT ops_queue_demo_purge($1::uuid) AS job_id", [operatorId]))[0]?.job_id;
      if (typeof id !== "string") throw new Error("the demo purge was not queued");
      return id;
    },

    async auditPage(f) {
      if (f.operatorId !== null && !UUID.test(f.operatorId)) throw new Error("the operator id must be a UUID");
      if (f.action !== null && !ACTION.test(f.action)) throw new Error("the action must be an ops_audit action code");
      if ((f.from !== null && !isDay(f.from)) || (f.to !== null && !isDay(f.to))) throw new Error("the days must be YYYY-MM-DD");
      if (!Number.isInteger(f.limit) || f.limit < 1 || f.limit > OPS_AUDIT_MAX_LIMIT) throw new Error("the limit is out of range");
      if (!Number.isInteger(f.offset) || f.offset < 0 || f.offset > OPS_AUDIT_MAX_OFFSET) throw new Error("the offset is out of range");
      // The days are UTC: from 00:00 UTC of `from` up to (not including) 00:00 UTC of the day after `to`.
      const rows = await q(
        "SELECT a.id, a.operator_id, o.email, a.action, a.target_kind, a.target_id, a.before, a.after, a.at FROM ops_audit a JOIN operators o ON o.id = a.operator_id " +
          "WHERE ($1::uuid IS NULL OR a.operator_id = $1::uuid) AND ($2::text IS NULL OR a.action = $2::text) " +
          "AND ($3::date IS NULL OR a.at >= ($3::date)::timestamp AT TIME ZONE 'UTC') AND ($4::date IS NULL OR a.at < ($4::date + 1)::timestamp AT TIME ZONE 'UTC') " +
          "ORDER BY a.at DESC, a.id DESC LIMIT $5 OFFSET $6",
        [f.operatorId, f.action, f.from, f.to, f.limit + 1, f.offset],
      );
      return {
        hasMore: rows.length > f.limit,
        rows: rows.slice(0, f.limit).map((r) => ({
          id: text(r.id),
          operatorId: text(r.operator_id),
          operatorEmail: text(r.email),
          action: text(r.action),
          targetKind: text(r.target_kind),
          targetId: r.target_id === null || r.target_id === undefined ? null : text(r.target_id),
          before: r.before ?? null,
          after: r.after ?? null,
          at: date(r.at),
        })),
      };
    },

    async auditChoices() {
      const operators = (await q("SELECT id, email FROM operators ORDER BY email, id")).map((r) => ({ id: text(r.id), email: text(r.email) }));
      const actions = (await q("SELECT DISTINCT action FROM ops_audit ORDER BY action")).map((r) => text(r.action));
      return { operators, actions };
    },

    // ─── Workspace plans, charges and requests ───

    async assignPlan(workspaceId, plan, operatorId) {
      checkUuid(workspaceId, "workspace");
      checkUuid(operatorId, "operator");
      if (!UUID.test(plan) && !CODE.test(plan)) return no("no_plan");
      return call("SELECT ops_assign_plan($1::uuid, $2, $3::uuid) AS id", [workspaceId, plan, operatorId], (r) => ({ workspacePlanId: text(r?.id) }));
    },

    async addCharge(workspaceId, chargeCode, quantity, note, operatorId) {
      checkUuid(workspaceId, "workspace");
      checkUuid(operatorId, "operator");
      if (!CODE.test(chargeCode)) return no("no_charge");
      if (!Number.isSafeInteger(quantity)) return no("bad_quantity");
      return call("SELECT ops_add_charge($1::uuid, $2, $3::integer, $4, $5::uuid) AS id", [workspaceId, chargeCode, quantity, note, operatorId], (r) => ({ workspaceChargeId: text(r?.id) }));
    },

    async closePlanRequest(requestId, status, note, operatorId) {
      checkUuid(requestId, "plan request");
      checkUuid(operatorId, "operator");
      return call("SELECT ops_close_plan_request($1::uuid, $2, $3, $4::uuid) AS workspace_id", [requestId, status, note, operatorId], (r) => ({ workspaceId: text(r?.workspace_id) }));
    },

    async goLiveFacts() {
      const rows = await q("SELECT workspace_id, sandbox, demo, live_since, grievance_contact_set, plan_code FROM ops_go_live_facts()");
      return rows.map((r) => ({
        workspaceId: text(r.workspace_id),
        sandbox: r.sandbox === true,
        demo: r.demo === true,
        liveSince: r.live_since == null ? null : date(r.live_since).toISOString(),
        grievanceContactSet: r.grievance_contact_set === true,
        planCode: textOrNull(r.plan_code),
      }));
    },

    async setLive(workspaceId, live, reason, operatorId) {
      checkUuid(workspaceId, "workspace");
      checkUuid(operatorId, "operator");
      const r = reason.trim();
      if (r.length < 1 || r.length > GO_LIVE_REASON_MAX) return no("bad_reason");
      return call("SELECT ops_set_live($1::uuid, $2::boolean, $3, $4::uuid) AS id", [workspaceId, live, r, operatorId], (row) => ({ eventId: text(row?.id) }));
    },

    async planRequests(status) {
      if (status !== null && !REQUEST_STATUSES.includes(status)) throw new Error("the status must be open, done or declined");
      const rows = await q(
        "SELECT id, workspace_id, workspace_name, requested_plan_code, message, status, operator_note, created_at, closed_at FROM ops_plan_requests($1)",
        [status],
      );
      return rows.map((r) => {
        const s = text(r.status) as PlanRequestStatus;
        return {
          id: text(r.id),
          workspaceId: text(r.workspace_id),
          workspaceName: text(r.workspace_name),
          requestedPlanCode: text(r.requested_plan_code),
          message: textOrNull(r.message),
          status: REQUEST_STATUSES.includes(s) ? s : "open",
          operatorNote: textOrNull(r.operator_note),
          createdAt: date(r.created_at),
          closedAt: dateOrNull(r.closed_at),
        };
      });
    },

    async workspaceCharges(month) {
      const rows = await q("SELECT id, workspace_id, code, name, kind, quantity, unit_price_inr, total_inr, added_at FROM ops_workspace_charges($1::date)", [checkMonth(month)]);
      return rows.map((r) => {
        const kind = text(r.kind) as ChargeKind;
        return {
          id: text(r.id),
          workspaceId: text(r.workspace_id),
          code: text(r.code),
          name: text(r.name),
          kind: CHARGE_KINDS.includes(kind) ? kind : "one_time",
          quantity: num(r.quantity),
          unitPriceInr: num(r.unit_price_inr),
          totalInr: num(r.total_inr),
          addedAt: date(r.added_at),
        };
      });
    },

    async usageCounters(month) {
      const rows = await q("SELECT workspace_id, key, value, overage FROM ops_usage_counters($1::date)", [checkMonth(month)]);
      const out: OpsUsageCounter[] = [];
      for (const r of rows) {
        const key = text(r.key);
        if (isLimitKey(key)) out.push({ workspaceId: text(r.workspace_id), key, value: num(r.value), overage: num(r.overage) });
      }
      return out;
    },

    // ─── Plans ───

    async plans() {
      return (await q(`${PLAN_SQL} ORDER BY p.display_order, p.code, p.version DESC`)).map(planOf);
    },

    async createPlan(plan, operatorId) {
      if (!CODE.test(plan.code) || !planFieldsValid(plan) || !limitsValid(plan.limits)) return no("invalid");
      return write(operatorId, async (tq) => {
        if ((await tq("SELECT 1 FROM plans WHERE code = $1", [plan.code])).length > 0) throw new Refused("duplicate");
        const id = text(
          (
            await tq(
              "INSERT INTO plans (code, version, name, description, price_monthly_inr, price_yearly_inr, features, display_order, state) " +
                "VALUES ($1, 1, $2, $3, $4, $5, $6::jsonb, $7, 'draft') RETURNING id",
              [plan.code, plan.name, plan.description, plan.priceMonthlyInr, plan.priceYearlyInr, JSON.stringify(plan.features), plan.displayOrder],
            )
          )[0]?.id,
        );
        await setLimits(tq, id, plan.limits);
        await audit(tq, operatorId, "plan_created", "plan", id, null, planAudit(await readPlan(tq, id)));
        return { id };
      });
    },

    async createDraftVersion(planId, operatorId) {
      checkUuid(planId, "plan");
      return write(operatorId, async (tq) => {
        const from = await lockedPlan(tq, planId);
        if (from.state === "draft") throw new Refused("draft_exists");
        // Every version of the code, locked, so two operators cannot both take the next number.
        const versions = await tq("SELECT version, state FROM plans WHERE code = $1 FOR UPDATE", [from.code]);
        if (versions.some((v) => v.state === "draft")) throw new Refused("draft_exists");
        const version = Math.max(...versions.map((v) => num(v.version))) + 1;
        const id = text(
          (
            await tq(
              "INSERT INTO plans (code, version, name, description, price_monthly_inr, price_yearly_inr, features, display_order, state) " +
                "SELECT code, $2, name, description, price_monthly_inr, price_yearly_inr, features, display_order, 'draft' FROM plans WHERE id = $1::uuid RETURNING id",
              [planId, version],
            )
          )[0]?.id,
        );
        await tq("INSERT INTO plan_limits (plan_id, key, value, mode) SELECT $2::uuid, key, value, mode FROM plan_limits WHERE plan_id = $1::uuid", [planId, id]);
        await audit(tq, operatorId, "plan_version_created", "plan", id, { from_plan_id: from.id, code: from.code, version: from.version }, planAudit(await readPlan(tq, id)));
        return { id, version };
      });
    },

    async editDraft(planId, edit, operatorId) {
      checkUuid(planId, "plan");
      if (!planFieldsValid(edit) || (edit.limits !== undefined && !limitsValid(edit.limits))) return no("invalid");
      return write(operatorId, async (tq) => {
        const before = await lockedPlan(tq, planId);
        if (before.state !== "draft") throw new Refused("not_draft");
        await tq(
          "UPDATE plans SET name = $2, description = $3, price_monthly_inr = $4, price_yearly_inr = $5, features = $6::jsonb, display_order = $7 WHERE id = $1::uuid",
          [
            planId,
            edit.name ?? before.name,
            edit.description ?? before.description,
            edit.priceMonthlyInr === undefined ? before.priceMonthlyInr : edit.priceMonthlyInr,
            edit.priceYearlyInr === undefined ? before.priceYearlyInr : edit.priceYearlyInr,
            JSON.stringify(edit.features ?? before.features),
            edit.displayOrder ?? before.displayOrder,
          ],
        );
        if (edit.limits) await setLimits(tq, planId, edit.limits);
        await audit(tq, operatorId, "plan_edited", "plan", planId, planAudit(before), planAudit(await readPlan(tq, planId)));
        return { id: planId };
      });
    },

    async publishPlan(planId, operatorId) {
      checkUuid(planId, "plan");
      return write(operatorId, async (tq) => {
        const before = await lockedPlan(tq, planId);
        if (before.state !== "draft") throw new Refused("not_draft");
        await tq("UPDATE plans SET state = 'published' WHERE id = $1::uuid", [planId]);
        await audit(tq, operatorId, "plan_published", "plan", planId, { code: before.code, version: before.version, state: "draft" }, planAudit(await readPlan(tq, planId)));
        return { id: planId };
      });
    },

    async retirePlan(planId, operatorId) {
      checkUuid(planId, "plan");
      return write(operatorId, async (tq) => {
        const before = await lockedPlan(tq, planId);
        if (before.state === "retired") throw new Refused("retired");
        await tq("UPDATE plans SET state = 'retired' WHERE id = $1::uuid", [planId]);
        await audit(tq, operatorId, "plan_retired", "plan", planId, { code: before.code, version: before.version, state: before.state }, { code: before.code, version: before.version, state: "retired" });
        return { id: planId };
      });
    },

    async reorderPlans(codes, operatorId) {
      if (codes.length === 0 || codes.length > 100 || !codes.every((c) => CODE.test(c)) || new Set(codes).size !== codes.length) return no("invalid");
      return write(operatorId, async (tq) => {
        const rows = await tq("SELECT code, min(display_order) AS display_order FROM plans WHERE code = ANY($1::text[]) GROUP BY code", [codes]);
        if (rows.length !== codes.length) throw new Refused("no_plan");
        const before = Object.fromEntries(rows.map((r) => [text(r.code), num(r.display_order)]));
        for (const [i, code] of codes.entries()) await tq("UPDATE plans SET display_order = $2 WHERE code = $1", [code, i]);
        await audit(tq, operatorId, "plans_reordered", "plan", null, { display_order: before }, { display_order: Object.fromEntries(codes.map((c, i) => [c, i])) });
        return { codes: [...codes] };
      });
    },

    // ─── Service charges ───

    async serviceCharges() {
      return (await q(`${CHARGE_SQL} ORDER BY state = 'retired', name, code`)).map(chargeOf);
    },

    async createCharge(charge, operatorId) {
      if (!CODE.test(charge.code) || !textIn(charge.name, 1, 80) || !textIn(charge.description, 0, 300) || !CHARGE_KINDS.includes(charge.kind) || !price(charge.priceInr)) return no("invalid");
      return write(operatorId, async (tq) => {
        const r = (
          await tq(`INSERT INTO service_charges (code, name, description, kind, price_inr, state) VALUES ($1, $2, $3, $4, $5, 'draft') RETURNING ${CHARGE_COLUMNS}`, [
            charge.code,
            charge.name,
            charge.description,
            charge.kind,
            charge.priceInr,
          ])
        )[0];
        const created = chargeOf(r ?? {});
        await audit(tq, operatorId, "charge_created", "service_charge", created.id, null, chargeAudit(created));
        return { id: created.id };
      });
    },

    async editCharge(chargeId, edit, operatorId) {
      checkUuid(chargeId, "service charge");
      if (!chargeFieldsValid(edit)) return no("invalid");
      return write(operatorId, async (tq) => {
        const before = await lockedCharge(tq, chargeId);
        if (before.state === "retired") throw new Refused("retired");
        const priceInr = edit.priceInr === undefined ? before.priceInr : edit.priceInr;
        if (before.state === "published" && priceInr === null) throw new Refused("no_price");
        const after: OpsServiceCharge = { ...before, name: edit.name ?? before.name, description: edit.description ?? before.description, kind: edit.kind ?? before.kind, priceInr };
        await tq("UPDATE service_charges SET name = $2, description = $3, kind = $4, price_inr = $5 WHERE id = $1::uuid", [chargeId, after.name, after.description, after.kind, after.priceInr]);
        await audit(tq, operatorId, "charge_edited", "service_charge", chargeId, chargeAudit(before), chargeAudit(after));
        return { id: chargeId };
      });
    },

    async publishCharge(chargeId, operatorId) {
      checkUuid(chargeId, "service charge");
      return write(operatorId, async (tq) => {
        const before = await lockedCharge(tq, chargeId);
        if (before.state === "retired") throw new Refused("retired");
        if (before.state !== "draft") throw new Refused("not_draft");
        if (before.priceInr === null) throw new Refused("no_price");
        await tq("UPDATE service_charges SET state = 'published' WHERE id = $1::uuid", [chargeId]);
        await audit(tq, operatorId, "charge_published", "service_charge", chargeId, chargeAudit(before), chargeAudit({ ...before, state: "published" }));
        return { id: chargeId };
      });
    },

    async retireCharge(chargeId, operatorId) {
      checkUuid(chargeId, "service charge");
      return write(operatorId, async (tq) => {
        const before = await lockedCharge(tq, chargeId);
        if (before.state === "retired") throw new Refused("retired");
        await tq("UPDATE service_charges SET state = 'retired' WHERE id = $1::uuid", [chargeId]);
        await audit(tq, operatorId, "charge_retired", "service_charge", chargeId, chargeAudit(before), chargeAudit({ ...before, state: "retired" }));
        return { id: chargeId };
      });
    },

    // ─── Unit costs ───

    async unitCosts() {
      // value::text keeps the 4 decimal places as stored; effective_from::text keeps the day as written (no local-time Date).
      const rows = await q("SELECT id, key, model, value::text AS value, effective_from::text AS effective_from, sharing, created_at FROM unit_costs ORDER BY key, model NULLS FIRST, effective_from DESC, created_at DESC");
      const out: OpsUnitCost[] = [];
      for (const r of rows) {
        const key = text(r.key) as UnitCostKey;
        if (!(UNIT_COST_KEYS as readonly string[]).includes(key)) continue;
        const sharing = textOrNull(r.sharing);
        out.push({
          id: text(r.id),
          key,
          model: textOrNull(r.model),
          valueInr: num(r.value),
          effectiveFrom: text(r.effective_from),
          sharing: sharing === "even" || sharing === "usage" ? sharing : null,
          createdAt: date(r.created_at),
        });
      }
      return out;
    },

    async addUnitCost(cost, operatorId) {
      if (!unitCostValid(cost)) return no("invalid");
      return write(operatorId, async (tq) => {
        const id = text(
          (
            await tq("INSERT INTO unit_costs (key, model, value, effective_from, sharing) VALUES ($1, $2, $3::numeric, $4::date, $5) RETURNING id", [
              cost.key,
              cost.model,
              cost.valueInr.toFixed(4),
              cost.effectiveFrom,
              cost.sharing,
            ])
          )[0]?.id,
        );
        await audit(tq, operatorId, "unit_cost_added", "unit_cost", id, null, { key: cost.key, model: cost.model, value_inr: cost.valueInr.toFixed(4), effective_from: cost.effectiveFrom, sharing: cost.sharing });
        return { id };
      });
    },
  };
}
