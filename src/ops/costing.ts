// Costing for the operator console and the owner's statement estimate (CR-01 task 64.1; CR1-R57.1 to CR1-R57.3,
// CR1-R54.6, CR1-R55.1, CR1-R58.1, CR1-R59.1; Addendum 16.6). Pure: plain data in, plain data out, no database and no clock.
// This module is the one place cost, revenue and margin maths lives. The stores map their rows to the input types below
// (unit_costs, ops_ai_usage, ops_storage_bytes, ops_workspace_summary, workspace_plans and workspace_charges).
//
// Units and rounding
//   * Money is held in integer paise (1/100 of a rupee). Every money figure this module returns is a `Money`
//     ({ paise, estimate: true }), because AWS billing is not read and each figure must be labelled "Estimate" (CR1-R57.3).
//   * A unit cost is held in integer ten-thousandths of a rupee (`valueE4`, 1/100 of a paisa), exactly what
//     unit_costs.value numeric(14, 4) can hold, so a rate such as ₹0.0025 per 1,000 tokens is never a float.
//   * Products of tokens or bytes and a rate are summed exactly as bigint and rounded once, half up, to whole paise: per
//     workspace for the AI cost (not per row or per day) and per workspace for storage. Lines that must add up to a rounded
//     total (the per-model AI lines, the stack shares) are apportioned by largest remainder, so they add up exactly.
//   * Plan prices and service charge prices are whole rupees, as the plans and service_charges tables store them.
//   * formatRupees shows whole rupees with Indian digit grouping (₹1,23,456), rounding half up (away from zero below 0).
//
// Which rate is in force (unit_costs effective_from)
//   * A rate applies from its effective date onwards until a later one of the same kind (and model) takes over.
//   * AI rates are taken per UTC day of each usage row: the rate with the latest effective date on or before that day
//     (design: "at the rate effective on each day"), so a rate change in the middle of a month splits the month.
//   * The monthly kinds (storage per GB-month, the fixed monthly stack cost) use the rate in force on the last day of the
//     month: a rate entered for a month counts for that whole month, so a new rate shows in this month's estimate at once.
//   * An AI rate for a model id wins over a rate with no model, which applies to every model without its own rate.
//   * Two rates of the same kind, model and date: the one listed last wins (the table makes them unique anyway).
//   * No rate in force reads as 0 and is reported in `missing`, so the page can say which rate is not set.
//   * Answers of the Simulators (model "simulator") cost nothing and never need a rate, as in aiCostInr.
//
// Storage: GB means 2^30 bytes (a GiB), as the design writes it and as AWS bills a "GB-month". The bytes are those of the
// workspace's source items, card photos and uploads (CR1-R57.2), counted for the whole month (no proration).
//
// The fixed monthly stack cost is shared among the active workspaces: every workspace given for the month that is not a
// demo copy. "even" splits it equally; "usage" splits it by each workspace's AI cost plus storage cost of the month. When no
// active workspace has any usage cost, "usage" falls back to an even split. The remainder paise go to the largest
// remainders (ties in workspace id order), so the shares add up exactly to the fixed cost. With no active workspace the
// whole fixed cost is reported as unshared.
//
// Revenue of a month: the plan's monthly price (whole month, no proration) plus the month's service charges. The yearly price
// (CR2-R16.1): no billing period is recorded for a workspace (workspace_plans copies both prices of the version but not which
// one the workspace pays, and billing is manual, OD-X = A), so a month counts the monthly price. The yearly price is carried
// for the pages to show next to it; a plan with a yearly price and no monthly price brings no plan revenue in a month and says
// so (revenueNote "yearly_only") rather than reading as not priced. The service charges: a one-time or per-event charge in
// the month it was added, price times quantity; a monthly charge in every month from the month it was added, for each row the
// caller passes. The console and the owner's statement pass only the month's workspace_charges rows
// (ops_workspace_charges(month)), so an operator adds a monthly charge again each month (migration 0036; docs/decisions.md,
// phase M). Demo copies bring no revenue. Margin = revenue - cost; the margin percent (one decimal, half away from zero) is
// given only when revenue is above 0.
import { SIMULATOR_MODEL } from "../platform/ai-gateway/index.ts";
import { groupIndian } from "../views/money.ts";

// ─── Labels ───

/** The label every cost, revenue and margin figure carries on the console (CR1-R57.3). */
export const ESTIMATE_LABEL = "Estimate";
/** The fixed text of the owner's statement estimate (CR1-R59.1). */
export const STATEMENT_LABEL = "Estimate. You will receive an invoice separately.";
export const STATEMENT_GST_NOTE = "Excluding GST.";
export const NO_PLAN_GROUP = "No plan";
export const DEMO_GROUP = "Demo copies";

// ─── Types ───

/** An amount in whole paise, always an estimate. */
export interface Money {
  readonly paise: number;
  readonly estimate: true;
}

export const UNIT_COST_KINDS = ["ai_input_per_1k", "ai_output_per_1k", "storage_per_gb_month", "stack_fixed_month"] as const;
export type UnitCostKind = (typeof UNIT_COST_KINDS)[number];

export const UNIT_COST_LABELS: Readonly<Record<UnitCostKind, string>> = {
  ai_input_per_1k: "AI cost per 1,000 input tokens",
  ai_output_per_1k: "AI cost per 1,000 output tokens",
  storage_per_gb_month: "Storage per GB-month",
  stack_fixed_month: "Fixed monthly cost of the stack",
};

export type StackShareRule = "even" | "usage";

/** One unit cost as entered by an Operator (a unit_costs row). */
export interface UnitCostRate {
  kind: UnitCostKind;
  /** The model id, for the AI kinds. Null: every model without its own rate. Ignored for the other kinds. */
  model: string | null;
  /** Rupees, as unit_costs.value returns it ("0.0250") or as a number, at most 4 decimals. */
  valueInr: string | number;
  /** YYYY-MM-DD: the first UTC day the rate applies. */
  effectiveFrom: string;
  /** stack_fixed_month only: how the fixed cost is shared. Default "even". */
  shareRule?: StackShareRule;
}

/** The rate in force for a kind (and model) on a day or for a month. */
export interface RateInForce {
  kind: UnitCostKind;
  /** The model the rate was asked for (AI kinds), else null. */
  model: string | null;
  /** Ten-thousandths of a rupee; 0 when missing. */
  valueE4: number;
  /** The effective date of the rate used; null when missing. */
  effectiveFrom: string | null;
  missing: boolean;
  /** The sharing rule of a stack_fixed_month rate; "even" for the other kinds and when missing. */
  shareRule: StackShareRule;
}

/** A rate that was needed but is not in force: the figure it feeds counts it as 0. */
export interface MissingRate {
  kind: UnitCostKind;
  model: string | null;
}

/** One ai_usage_calls aggregate (OpsAiUsageRow fits). */
export interface AiUsageInput {
  workspaceId: string;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface AiTokensCost {
  inputTokens: number;
  outputTokens: number;
  cost: Money;
}

export interface AiModelCost extends AiTokensCost {
  model: string;
}

export interface AiWorkspaceCost extends AiTokensCost {
  workspaceId: string;
  /** By model id; the model costs add up exactly to `cost`. */
  models: AiModelCost[];
}

export interface AiCostResult {
  month: string;
  /** By workspace id. */
  workspaces: AiWorkspaceCost[];
  /** The sum of the workspace costs. */
  total: Money;
  missing: MissingRate[];
}

export interface AiCostGroups {
  groups: Map<string, AiTokensCost>;
  /** The sum of the group costs, so a table of the groups adds up. */
  total: Money;
  missing: MissingRate[];
}

/** The stored bytes of a workspace (OpsStorageRow fits). */
export interface StorageInput {
  workspaceId: string;
  bytes: number;
}

export interface StorageWorkspaceCost {
  workspaceId: string;
  bytes: number;
  cost: Money;
}

export interface StorageCostResult {
  rate: RateInForce;
  workspaces: StorageWorkspaceCost[];
  total: Money;
  missing: MissingRate[];
}

export interface StackShareResult {
  rule: StackShareRule;
  /** The rule actually used: "even" when "usage" had no usage to go by, "none" when no workspace is active. */
  applied: StackShareRule | "none";
  fixed: Money;
  /** One share per workspace given (0 for demo copies); the shares add up to `fixed` minus `unshared`. */
  shares: Map<string, Money>;
  /** The fixed cost left with no active workspace to carry it. */
  unshared: Money;
}

export type ChargeKind = "one_time" | "monthly" | "per_event";

/** A service charge added to a workspace (a workspace_charges row, price copied when added). */
export interface ChargeInput {
  code?: string;
  name: string;
  kind: ChargeKind;
  /** Whole rupees, excluding GST. */
  priceInr: number;
  quantity: number;
  /** When it was added: YYYY-MM-DD or a timestamp, read in UTC. */
  addedOn: string | Date;
}

export interface WorkspaceChargeInput extends ChargeInput {
  workspaceId: string;
}

export interface ChargeLine {
  code: string | null;
  name: string;
  kind: ChargeKind;
  quantity: number;
  unitPrice: Money;
  amount: Money;
  /** YYYY-MM-DD (UTC). */
  addedOn: string;
}

/** The plan version a workspace is on. */
export interface PlanInput {
  code: string;
  version: number;
  name: string;
  /** Whole rupees excluding GST; null while the plan has no price. */
  priceMonthlyInr: number | null;
  /** Whole rupees excluding GST for a year; null or absent when the plan has no yearly price. Shown, never counted in a month. */
  priceYearlyInr?: number | null;
  displayOrder?: number;
}

export interface CostingWorkspace {
  id: string;
  name: string;
  /** A Demo_Copy. */
  demo: boolean;
  plan: PlanInput | null;
  /** When given, a workspace created after the month's last day is left out of that month. */
  createdAt?: string | Date;
}

export type CostLineKey = "ai" | "storage" | "stack";

export interface CostLine {
  key: CostLineKey;
  label: string;
  cost: Money;
}

export const COST_LINE_LABELS: Readonly<Record<CostLineKey, string>> = {
  ai: "AI",
  storage: "Storage",
  stack: "Share of the stack",
};

/** Why a workspace has no plan revenue, or null when it has. yearly_only: the plan has a yearly price and no monthly one. */
export type RevenueNote = "demo" | "no_plan" | "not_priced" | "yearly_only" | null;

export interface WorkspaceEstimate {
  workspaceId: string;
  name: string;
  demo: boolean;
  plan: PlanInput | null;
  month: string;
  /** Always the three lines ai, storage, stack, in that order. */
  lines: CostLine[];
  aiModels: AiModelCost[];
  storageBytes: number;
  cost: Money;
  /** The plan's monthly price, or null when there is no plan or no price. */
  planPrice: Money | null;
  /** The plan price counted as revenue (0 for a demo copy, no plan or no price). */
  planRevenue: Money;
  /** The month's service charges (listed for a demo copy too, but not counted). */
  charges: ChargeLine[];
  chargeRevenue: Money;
  revenue: Money;
  margin: Money;
  /** Margin over revenue in percent with one decimal; null when revenue is 0. */
  marginPercent: number | null;
  revenueNote: RevenueNote;
}

export interface WorkspaceCostParts {
  ai?: AiWorkspaceCost;
  storage?: StorageWorkspaceCost;
  stack?: Money;
}

export interface MonthCostingInput {
  /** YYYY-MM (UTC). */
  month: string;
  workspaces: readonly CostingWorkspace[];
  /** Rows of any days; those outside the month are left out. */
  aiUsage: readonly AiUsageInput[];
  storage: readonly StorageInput[];
  rates: readonly UnitCostRate[];
  charges: readonly WorkspaceChargeInput[];
}

export interface MarginFigures {
  cost: Money;
  revenue: Money;
  margin: Money;
  marginPercent: number | null;
}

export interface MonthEstimate {
  month: string;
  label: typeof ESTIMATE_LABEL;
  /** In the order given, without workspaces created after the month. */
  workspaces: WorkspaceEstimate[];
  ai: AiCostResult;
  storage: StorageCostResult;
  stack: StackShareResult & { rate: RateInForce };
  /** Cost no listed workspace carries: the unshared stack cost and usage of workspaces not in the list. */
  otherCost: Money;
  /** All workspaces plus `otherCost`. */
  totals: MarginFigures;
  /** Every rate that was needed and not in force, by kind then model. */
  missing: MissingRate[];
}

export type RollupGroup = "plan" | "no_plan" | "demo";

export interface PlanRollupRow extends MarginFigures {
  /** The plan code, or "no_plan" or "demo". */
  key: string;
  group: RollupGroup;
  label: string;
  workspaceCount: number;
  /** Workspaces on a plan with no price (counted with no plan revenue). */
  unpricedCount: number;
  planRevenue: Money;
  chargeRevenue: Money;
}

export interface StatementEstimate {
  month: string;
  /** The plan's monthly price, or null when there is no plan or no price. */
  plan: Money | null;
  /** The plan's yearly price, shown next to the monthly one; never added to the month's total (no billing period is recorded). */
  planYearly: Money | null;
  priced: boolean;
  charges: ChargeLine[];
  chargesTotal: Money;
  /** Plan plus charges, excluding GST. */
  total: Money;
  label: typeof STATEMENT_LABEL;
  gstNote: typeof STATEMENT_GST_NOTE;
}

// ─── Integer helpers ───

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const AI_DIVISOR = 100_000n; // tokens × E4 rate per 1,000 tokens → paise
const STORAGE_DIVISOR = 2n ** 30n * 100n; // bytes × E4 rate per GB-month → paise
const E4_PER_PAISA = 100n;
const PAISE_PER_RUPEE = 100;

/** n / d rounded to the nearest integer, halves away from zero. `d` > 0. */
function divHalfUp(n: bigint, d: bigint): bigint {
  return n >= 0n ? (2n * n + d) / (2n * d) : -((2n * -n + d) / (2n * d));
}

function toSafe(b: bigint): number {
  if (b > MAX_SAFE || b < -MAX_SAFE) throw new RangeError("an amount is too large to show");
  return Number(b);
}

const money = (paise: number | bigint): Money => ({ paise: typeof paise === "bigint" ? toSafe(paise) : paise, estimate: true });
const ZERO: Money = money(0);
const sumMoney = (xs: readonly Money[]): Money => money(xs.reduce((s, m) => s + m.paise, 0));

/** A count of tokens or bytes: negative, fractional or non-finite input counts as its whole non-negative part (or 0). */
const count = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);

/**
 * Splits `total` (≥ 0) in proportion to `weights` (≥ 0) so the parts add up exactly: floors first, then one more to the
 * largest remainders, ties to the earlier index. All-zero weights split evenly.
 */
export function apportion(total: bigint, weights: readonly bigint[]): bigint[] {
  if (weights.length === 0) return [];
  if (total < 0n) throw new RangeError("the total to share cannot be below 0");
  const sum = weights.reduce((s, w) => s + w, 0n);
  const ws = sum === 0n ? weights.map(() => 1n) : weights;
  const whole = sum === 0n ? BigInt(weights.length) : sum;
  const parts = ws.map((w) => (total * w) / whole);
  let left = total - parts.reduce((s, p) => s + p, 0n);
  const order = ws.map((w, i) => ({ i, rem: (total * w) % whole })).sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (const { i } of order) {
    if (left <= 0n) break;
    parts[i] = (parts[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return parts;
}

// ─── Days and months ───

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isDay(s: string): boolean {
  if (!DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function assertMonth(month: string): void {
  if (!MONTH.test(month)) throw new RangeError("the month must be YYYY-MM");
}

function assertDay(day: string): void {
  if (!isDay(day)) throw new RangeError("the day must be a real day written as YYYY-MM-DD");
}

/** The last UTC day of a YYYY-MM month, YYYY-MM-DD. */
export function monthEnd(month: string): string {
  assertMonth(month);
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** A YYYY-MM-DD day or a timestamp as the UTC day. */
function dayOf(v: string | Date): string {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) throw new RangeError("the date is not a real date");
    return v.toISOString().slice(0, 10);
  }
  const s = v.length > 10 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString().slice(0, 10) : v;
  assertDay(s);
  return s;
}

// ─── Rates ───

const RATE_TEXT = /^(\d{1,10})(?:\.(\d{1,4}))?$/;

/** Rupees (text with at most 4 decimals, or a number) as ten-thousandths of a rupee. */
export function rateE4(valueInr: string | number): number {
  if (typeof valueInr === "number") {
    const u = Math.round(valueInr * 10_000);
    if (!Number.isFinite(valueInr) || valueInr < 0 || !Number.isSafeInteger(u)) throw new RangeError("a unit cost must be a number of rupees of at least 0");
    return u;
  }
  const m = RATE_TEXT.exec(valueInr.trim());
  if (!m) throw new RangeError("a unit cost must be rupees with at most 4 decimals");
  return Number(m[1]) * 10_000 + Number((m[2] ?? "").padEnd(4, "0"));
}

const isAiKind = (k: UnitCostKind): boolean => k === "ai_input_per_1k" || k === "ai_output_per_1k";

interface ParsedRate {
  kind: UnitCostKind;
  model: string | null;
  valueE4: number;
  effectiveFrom: string;
  shareRule: StackShareRule;
}

function parseRates(rates: readonly UnitCostRate[]): ParsedRate[] {
  return rates.map((r) => {
    if (!(UNIT_COST_KINDS as readonly string[]).includes(r.kind)) throw new RangeError("unknown unit cost kind");
    assertDay(r.effectiveFrom);
    return {
      kind: r.kind,
      model: isAiKind(r.kind) ? (r.model ?? null) : null,
      valueE4: rateE4(r.valueInr),
      effectiveFrom: r.effectiveFrom,
      shareRule: r.kind === "stack_fixed_month" && r.shareRule === "usage" ? "usage" : "even",
    };
  });
}

function pick(rates: readonly ParsedRate[], kind: UnitCostKind, model: string | null, day: string): ParsedRate | null {
  let best: ParsedRate | null = null;
  for (const r of rates) {
    if (r.kind !== kind || r.model !== model || r.effectiveFrom > day) continue;
    if (!best || r.effectiveFrom >= best.effectiveFrom) best = r;
  }
  return best;
}

function inForce(rates: readonly ParsedRate[], kind: UnitCostKind, day: string, model: string | null): RateInForce {
  const m = isAiKind(kind) ? model : null;
  const r = (m !== null ? pick(rates, kind, m, day) : null) ?? pick(rates, kind, null, day);
  return r
    ? { kind, model: m, valueE4: r.valueE4, effectiveFrom: r.effectiveFrom, missing: false, shareRule: r.shareRule }
    : { kind, model: m, valueE4: 0, effectiveFrom: null, missing: true, shareRule: "even" };
}

/** The rate of `kind` (and `model`, for the AI kinds) in force on a UTC day: the latest effective date on or before it. */
export function rateOn(rates: readonly UnitCostRate[], kind: UnitCostKind, day: string, model: string | null = null): RateInForce {
  assertDay(day);
  return inForce(parseRates(rates), kind, day, model);
}

/** The rate in force for a whole month: the one in force on the month's last day (see the header). */
export function rateForMonth(rates: readonly UnitCostRate[], kind: UnitCostKind, month: string, model: string | null = null): RateInForce {
  return rateOn(rates, kind, monthEnd(month), model);
}

/**
 * The AI rates of the config (AI_COST_PER_1K_INPUT_INR, AI_COST_PER_1K_OUTPUT_INR, one pair for every model) as unit costs
 * in force since 1970, for a page that has no unit_costs rows to go by. A rate of 0 or below is left out, so it reads as
 * missing.
 */
export function ratesFromConfig(r: { inputPer1kInr: number; outputPer1kInr: number }): UnitCostRate[] {
  const out: UnitCostRate[] = [];
  const add = (kind: UnitCostKind, v: number): void => {
    if (Number.isFinite(v) && v > 0) out.push({ kind, model: null, valueInr: v, effectiveFrom: "1970-01-01" });
  };
  add("ai_input_per_1k", r.inputPer1kInr);
  add("ai_output_per_1k", r.outputPer1kInr);
  return out;
}

const missingKey = (m: MissingRate): string => `${m.kind}\u0000${m.model ?? ""}`;

function sortMissing(ms: Iterable<MissingRate>): MissingRate[] {
  const seen = new Map<string, MissingRate>();
  for (const m of ms) seen.set(missingKey(m), m);
  const order = (k: UnitCostKind): number => UNIT_COST_KINDS.indexOf(k);
  return [...seen.values()].sort((a, b) => order(a.kind) - order(b.kind) || (a.model ?? "").localeCompare(b.model ?? ""));
}

/** Plain words for a missing rate, for the page. */
export function missingRateWords(m: MissingRate): string {
  return `${UNIT_COST_LABELS[m.kind]}${m.model !== null ? ` for ${m.model}` : ""}: no rate is in force, so it counts as ₹0.`;
}

// ─── AI ───

interface AiAcc {
  input: number;
  output: number;
  exact: bigint;
}

function accumulateAi<R extends AiUsageInput>(
  rows: readonly R[],
  rates: readonly ParsedRate[],
  keep: (row: R) => boolean,
  keysOf: (row: R) => readonly string[],
): { accs: Map<string, AiAcc>; missing: MissingRate[] } {
  const accs = new Map<string, AiAcc>();
  const missing: MissingRate[] = [];
  const memo = new Map<string, RateInForce>();
  const rate = (kind: UnitCostKind, day: string, model: string): RateInForce => {
    const k = `${kind}\u0000${day}\u0000${model}`;
    let r = memo.get(k);
    if (!r) {
      r = inForce(rates, kind, day, model);
      memo.set(k, r);
    }
    return r;
  };
  for (const row of rows) {
    if (!keep(row)) continue;
    assertDay(row.day);
    const input = count(row.inputTokens);
    const output = count(row.outputTokens);
    let exact = 0n;
    if (row.model !== SIMULATOR_MODEL) {
      const ri = rate("ai_input_per_1k", row.day, row.model);
      const ro = rate("ai_output_per_1k", row.day, row.model);
      if (input > 0 && ri.missing) missing.push({ kind: ri.kind, model: row.model });
      if (output > 0 && ro.missing) missing.push({ kind: ro.kind, model: row.model });
      exact = BigInt(input) * BigInt(ri.valueE4) + BigInt(output) * BigInt(ro.valueE4);
    }
    for (const key of keysOf(row)) {
      const a = accs.get(key) ?? { input: 0, output: 0, exact: 0n };
      a.input += input;
      a.output += output;
      a.exact += exact;
      accs.set(key, a);
    }
  }
  return { accs, missing: sortMissing(missing) };
}

/**
 * AI cost of usage rows grouped by any key (a day, a purpose and model, a workspace): each group's exact sum rounded half
 * up to paise once. No month filter, for windows of days such as the AI spend tab.
 */
export function aiCostBy<R extends AiUsageInput>(rows: readonly R[], rates: readonly UnitCostRate[], keyOf: (row: R) => string): AiCostGroups {
  const { accs, missing } = accumulateAi(rows, parseRates(rates), () => true, (r) => [keyOf(r)]);
  const groups = new Map<string, AiTokensCost>();
  for (const [k, a] of accs) groups.set(k, { inputTokens: a.input, outputTokens: a.output, cost: money(divHalfUp(a.exact, AI_DIVISOR)) });
  return { groups, total: sumMoney([...groups.values()].map((g) => g.cost)), missing };
}

/**
 * AI cost of a month per workspace and per model: input and output tokens times the per-1,000 rates in force on each row's
 * day, summed exactly and rounded half up once per workspace. The model lines are apportioned to add up to it.
 */
export function aiCost(rows: readonly AiUsageInput[], rates: readonly UnitCostRate[], month: string): AiCostResult {
  assertMonth(month);
  const sep = "\u0000";
  const { accs, missing } = accumulateAi(
    rows,
    parseRates(rates),
    (r) => r.day.startsWith(`${month}-`),
    (r) => [r.workspaceId, `${r.workspaceId}${sep}${r.model}`],
  );
  const workspaces: AiWorkspaceCost[] = [];
  const ids = [...accs.keys()].filter((k) => !k.includes(sep)).sort();
  for (const id of ids) {
    const ws = accs.get(id) ?? { input: 0, output: 0, exact: 0n };
    const total = divHalfUp(ws.exact, AI_DIVISOR);
    const models = [...accs.entries()]
      .filter(([k]) => k.startsWith(`${id}${sep}`))
      .map(([k, a]) => ({ model: k.slice(id.length + 1), a }))
      .sort((x, y) => x.model.localeCompare(y.model));
    const parts = apportion(total, models.map((m) => m.a.exact));
    workspaces.push({
      workspaceId: id,
      inputTokens: ws.input,
      outputTokens: ws.output,
      cost: money(total),
      models: models.map((m, i) => ({ model: m.model, inputTokens: m.a.input, outputTokens: m.a.output, cost: money(parts[i] ?? 0n) })),
    });
  }
  return { month, workspaces, total: sumMoney(workspaces.map((w) => w.cost)), missing };
}

// ─── Storage ───

/** Bytes in one GB as this module counts it (2^30, see the header). */
export const BYTES_PER_GB = 2 ** 30;

/** Storage cost of a month per workspace: bytes / 2^30 × the GB-month rate, rounded half up per workspace. Whole month. */
export function storageCost(rows: readonly StorageInput[], rate: RateInForce): StorageCostResult {
  if (rate.kind !== "storage_per_gb_month") throw new RangeError("storageCost needs a storage_per_gb_month rate");
  const bytes = new Map<string, number>();
  for (const r of rows) bytes.set(r.workspaceId, (bytes.get(r.workspaceId) ?? 0) + count(r.bytes));
  const workspaces = [...bytes.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([workspaceId, b]) => ({ workspaceId, bytes: b, cost: money(divHalfUp(BigInt(b) * BigInt(rate.valueE4), STORAGE_DIVISOR)) }));
  const used = workspaces.some((w) => w.bytes > 0);
  return {
    rate,
    workspaces,
    total: sumMoney(workspaces.map((w) => w.cost)),
    missing: rate.missing && used ? [{ kind: rate.kind, model: null }] : [],
  };
}

// ─── Stack share ───

/** The fixed monthly stack cost of a rate in force, in paise (rounded half up). */
export function stackFixedPaise(rate: RateInForce): number {
  if (rate.kind !== "stack_fixed_month") throw new RangeError("stackFixedPaise needs a stack_fixed_month rate");
  return toSafe(divHalfUp(BigInt(rate.valueE4), E4_PER_PAISA));
}

/**
 * Shares the fixed monthly cost (paise) among the workspaces that are not demo copies: evenly, or by `usageShare` (each
 * workspace's AI plus storage cost of the month, paise). The shares add up exactly to the fixed cost (see the header).
 */
export function stackShare(
  fixedMonthlyPaise: number,
  rule: StackShareRule,
  workspaces: readonly { id: string; demo: boolean }[],
  usageShare: ReadonlyMap<string, number> = new Map(),
): StackShareResult {
  if (!Number.isSafeInteger(fixedMonthlyPaise) || fixedMonthlyPaise < 0) throw new RangeError("the fixed cost must be whole paise of at least 0");
  const shares = new Map<string, Money>();
  for (const w of workspaces) shares.set(w.id, ZERO);
  const active = [...new Set(workspaces.filter((w) => !w.demo).map((w) => w.id))].sort();
  const fixed = money(fixedMonthlyPaise);
  if (active.length === 0) return { rule, applied: "none", fixed, shares, unshared: fixed };
  const weights = active.map((id) => (rule === "usage" ? BigInt(count(usageShare.get(id) ?? 0)) : 1n));
  const applied: StackShareRule = rule === "usage" && weights.some((w) => w > 0n) ? "usage" : "even";
  const parts = apportion(BigInt(fixedMonthlyPaise), applied === "usage" ? weights : active.map(() => 1n));
  active.forEach((id, i) => shares.set(id, money(parts[i] ?? 0n)));
  return { rule, applied, fixed, shares, unshared: ZERO };
}

// ─── Revenue ───

const CHARGE_KINDS: readonly ChargeKind[] = ["one_time", "monthly", "per_event"];

function wholeRupees(n: number, what: string): number {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${what} must be whole rupees of at least 0`);
  return n;
}

/** The service charges that count in a month (see the header), oldest first. */
export function chargesForMonth(charges: readonly ChargeInput[], month: string): ChargeLine[] {
  assertMonth(month);
  const lines: ChargeLine[] = [];
  for (const c of charges) {
    if (!CHARGE_KINDS.includes(c.kind)) throw new RangeError("unknown service charge kind");
    if (!Number.isSafeInteger(c.quantity) || c.quantity < 0) throw new RangeError("a quantity must be a whole number of at least 0");
    const addedOn = dayOf(c.addedOn);
    const added = addedOn.slice(0, 7);
    if (c.kind === "monthly" ? added > month : added !== month) continue;
    const unit = BigInt(wholeRupees(c.priceInr, "a charge price")) * BigInt(PAISE_PER_RUPEE);
    lines.push({
      code: c.code ?? null,
      name: c.name,
      kind: c.kind,
      quantity: c.quantity,
      unitPrice: money(unit),
      amount: money(unit * BigInt(c.quantity)),
      addedOn,
    });
  }
  return lines.sort((a, b) => a.addedOn.localeCompare(b.addedOn) || a.name.localeCompare(b.name));
}

const planPriceOf = (plan: PlanInput | null): Money | null =>
  plan && plan.priceMonthlyInr !== null ? money(wholeRupees(plan.priceMonthlyInr, "a plan price") * PAISE_PER_RUPEE) : null;
const planYearlyOf = (plan: PlanInput | null): Money | null =>
  plan && plan.priceYearlyInr !== undefined && plan.priceYearlyInr !== null ? money(wholeRupees(plan.priceYearlyInr, "a plan price") * PAISE_PER_RUPEE) : null;

/** Margin percent with one decimal, half away from zero; null when revenue is not above 0. */
export function marginPercent(marginPaise: number, revenuePaise: number): number | null {
  if (revenuePaise <= 0) return null;
  return Number(divHalfUp(BigInt(marginPaise) * 1000n, BigInt(revenuePaise))) / 10;
}

const figures = (cost: Money, revenue: Money): MarginFigures => {
  const margin = money(revenue.paise - cost.paise);
  return { cost, revenue, margin, marginPercent: marginPercent(margin.paise, revenue.paise) };
};

/** One workspace's month: cost lines, total cost, revenue (plan price plus the month's charges), margin. */
export function workspaceEstimate(
  workspace: CostingWorkspace,
  month: string,
  parts: WorkspaceCostParts,
  charges: readonly (ChargeInput | WorkspaceChargeInput)[],
): WorkspaceEstimate {
  const own = charges.filter((c) => !("workspaceId" in c) || c.workspaceId === workspace.id);
  const lines: CostLine[] = [
    { key: "ai", label: COST_LINE_LABELS.ai, cost: parts.ai?.cost ?? ZERO },
    { key: "storage", label: COST_LINE_LABELS.storage, cost: parts.storage?.cost ?? ZERO },
    { key: "stack", label: COST_LINE_LABELS.stack, cost: parts.stack ?? ZERO },
  ];
  const cost = sumMoney(lines.map((l) => l.cost));
  const chargeLines = chargesForMonth(own, month);
  const planPrice = planPriceOf(workspace.plan);
  const yearlyOnly = !planPrice && workspace.plan !== null && planYearlyOf(workspace.plan) !== null;
  const revenueNote: RevenueNote = workspace.demo ? "demo" : !workspace.plan ? "no_plan" : yearlyOnly ? "yearly_only" : !planPrice ? "not_priced" : null;
  const planRevenue = workspace.demo ? ZERO : (planPrice ?? ZERO);
  const chargeRevenue = workspace.demo ? ZERO : sumMoney(chargeLines.map((l) => l.amount));
  const f = figures(cost, sumMoney([planRevenue, chargeRevenue]));
  return {
    workspaceId: workspace.id,
    name: workspace.name,
    demo: workspace.demo,
    plan: workspace.plan,
    month,
    lines,
    aiModels: parts.ai?.models ?? [],
    storageBytes: parts.storage?.bytes ?? 0,
    cost,
    planPrice,
    planRevenue,
    charges: chargeLines,
    chargeRevenue,
    revenue: f.revenue,
    margin: f.margin,
    marginPercent: f.marginPercent,
    revenueNote,
  };
}

/** Every workspace's estimate for a month in one call: AI, storage, the stack share, revenue and margin. */
export function monthEstimate(i: MonthCostingInput): MonthEstimate {
  const end = monthEnd(i.month);
  const workspaces = i.workspaces.filter((w) => w.createdAt === undefined || dayOf(w.createdAt) <= end);
  const ai = aiCost(i.aiUsage, i.rates, i.month);
  const storage = storageCost(i.storage, rateForMonth(i.rates, "storage_per_gb_month", i.month));
  const stackRate = rateForMonth(i.rates, "stack_fixed_month", i.month);
  const aiBy = new Map(ai.workspaces.map((w) => [w.workspaceId, w]));
  const stBy = new Map(storage.workspaces.map((w) => [w.workspaceId, w]));
  const usage = new Map(workspaces.map((w) => [w.id, (aiBy.get(w.id)?.cost.paise ?? 0) + (stBy.get(w.id)?.cost.paise ?? 0)]));
  const stack = { ...stackShare(stackFixedPaise(stackRate), stackRate.shareRule, workspaces, usage), rate: stackRate };
  const estimates = workspaces.map((w) => workspaceEstimate(w, i.month, { ai: aiBy.get(w.id), storage: stBy.get(w.id), stack: stack.shares.get(w.id) }, i.charges));
  const listed = new Set(workspaces.map((w) => w.id));
  const unlisted = [...ai.workspaces, ...storage.workspaces].filter((w) => !listed.has(w.workspaceId)).map((w) => w.cost);
  const otherCost = sumMoney([stack.unshared, ...unlisted]);
  const totals = figures(sumMoney([...estimates.map((e) => e.cost), otherCost]), sumMoney(estimates.map((e) => e.revenue)));
  const missing = sortMissing([...ai.missing, ...storage.missing, ...(stackRate.missing ? [{ kind: stackRate.kind, model: null }] : [])]);
  return { month: i.month, label: ESTIMATE_LABEL, workspaces: estimates, ai, storage, stack, otherCost, totals, missing };
}

// ─── Plan rollup ───

/**
 * Per plan for one month's estimates: workspace count, revenue (plan prices plus their charges), cost and margin. Demo
 * copies form their own group with no revenue, and workspaces with no plan form the "No plan" group (their charges count).
 * Plans come by display order, then name; then "No plan", then "Demo copies". Groups with no workspace are left out.
 */
export function planRollup(estimates: readonly WorkspaceEstimate[]): PlanRollupRow[] {
  interface Acc {
    key: string;
    group: RollupGroup;
    label: string;
    order: number;
    version: number;
    rows: WorkspaceEstimate[];
  }
  const groups = new Map<string, Acc>();
  for (const e of estimates) {
    const group: RollupGroup = e.demo ? "demo" : e.plan ? "plan" : "no_plan";
    const key = group === "plan" && e.plan ? e.plan.code : group;
    const a = groups.get(`${group}:${key}`) ?? {
      key,
      group,
      label: group === "demo" ? DEMO_GROUP : group === "no_plan" ? NO_PLAN_GROUP : (e.plan?.name ?? key),
      order: e.plan?.displayOrder ?? 0,
      version: e.plan?.version ?? 0,
      rows: [],
    };
    // The newest version names the group.
    if (group === "plan" && e.plan && e.plan.version > a.version) {
      a.label = e.plan.name;
      a.order = e.plan.displayOrder ?? a.order;
      a.version = e.plan.version;
    }
    a.rows.push(e);
    groups.set(`${group}:${key}`, a);
  }
  const rank: Record<RollupGroup, number> = { plan: 0, no_plan: 1, demo: 2 };
  return [...groups.values()]
    .sort((a, b) => rank[a.group] - rank[b.group] || a.order - b.order || a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
    .map((a) => {
      const planRevenue = sumMoney(a.rows.map((r) => r.planRevenue));
      const chargeRevenue = sumMoney(a.rows.map((r) => r.chargeRevenue));
      return {
        key: a.key,
        group: a.group,
        label: a.label,
        workspaceCount: a.rows.length,
        unpricedCount: a.rows.filter((r) => r.revenueNote === "not_priced").length,
        planRevenue,
        chargeRevenue,
        ...figures(sumMoney(a.rows.map((r) => r.cost)), sumMoney([planRevenue, chargeRevenue])),
      };
    });
}

// ─── Statement estimate ───

/**
 * The owner's statement estimate for a month (CR1-R59.1): the plan's monthly price plus the month's charges, excluding GST.
 * The yearly price, when given, is returned for the page to show; it is not added, because no billing period is recorded.
 */
export function statementEstimate(planPriceMonthlyInr: number | null, charges: readonly ChargeInput[], month: string, planPriceYearlyInr: number | null = null): StatementEstimate {
  const plan = planPriceMonthlyInr === null ? null : money(wholeRupees(planPriceMonthlyInr, "a plan price") * PAISE_PER_RUPEE);
  const planYearly = planPriceYearlyInr === null ? null : money(wholeRupees(planPriceYearlyInr, "a plan price") * PAISE_PER_RUPEE);
  const lines = chargesForMonth(charges, month);
  const chargesTotal = sumMoney(lines.map((l) => l.amount));
  return {
    month,
    plan,
    planYearly,
    priced: plan !== null,
    charges: lines,
    chargesTotal,
    total: sumMoney([plan ?? ZERO, chargesTotal]),
    label: STATEMENT_LABEL,
    gstNote: STATEMENT_GST_NOTE,
  };
}

// ─── Formatting ───

/** Whole rupees with Indian digit grouping: ₹1,23,456; -₹500. Paise are rounded half up (away from zero below 0). */
export function formatRupees(amount: Money | number): string {
  const paise = typeof amount === "number" ? amount : amount.paise;
  if (!Number.isSafeInteger(paise)) throw new RangeError("amount must be a whole number of paise");
  const rupees = divHalfUp(BigInt(paise), BigInt(PAISE_PER_RUPEE));
  const abs = rupees < 0n ? -rupees : rupees;
  return `${rupees < 0n ? "-" : ""}₹${groupIndian(abs.toString())}`;
}

/**
 * Rupees with the paise shown when there are any: ₹1,23,456, ₹0.42, -₹12.50. For the console's cost and margin figures, where a
 * month of AI calls often costs less than a rupee and whole rupees would read ₹0.
 */
export function formatRupeesPaise(amount: Money | number): string {
  const paise = typeof amount === "number" ? amount : amount.paise;
  if (!Number.isSafeInteger(paise)) throw new RangeError("amount must be a whole number of paise");
  const abs = Math.abs(paise);
  const rupees = groupIndian(String(Math.floor(abs / PAISE_PER_RUPEE)));
  const rest = abs % PAISE_PER_RUPEE;
  return `${paise < 0 ? "-" : ""}₹${rupees}${rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`}`;
}

/** A unit cost in rupees with its decimals as entered, trailing zeros dropped: ₹0.025, ₹1,500. */
export function formatRate(valueE4: number): string {
  if (!Number.isSafeInteger(valueE4) || valueE4 < 0) throw new RangeError("a rate must be whole ten-thousandths of a rupee");
  const whole = Math.floor(valueE4 / 10_000);
  const frac = String(valueE4 % 10_000).padStart(4, "0").replace(/0+$/, "");
  return `₹${groupIndian(String(whole))}${frac ? `.${frac}` : ""}`;
}
