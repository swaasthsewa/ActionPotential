// View-model for the operator console Operator audit tab (CR-01 task 59.2; CR1-R54.7, CR1-R53.5, CR1-P12). Pure.
// The ops_audit rows newest first, 50 a page, through src/ops/pg-store.ts auditPage(). The filters are plain GET values on
// /ops/audit: `operator` (an operator id), `action` (one action code), `from` and `to` (UTC days YYYY-MM-DD, both included)
// and `page`. A value that is not valid is left out and one fixed message says which filter was dropped; nothing from the
// URL is shown. Each row shows the operator's email (operators are not workspace people), the action in words with its
// code, the target and a short before and after summary (changeSummary of the workspace audit log).
// Phase M rows (CR2-R16.1): the plan, service charge, unit cost and plan request actions have words, and their target names the
// plan code and version, the charge code, the unit cost kind and model, or the requested plan, read from the row's own before
// and after values. Money in a summary reads in ₹ with Indian grouping (whole rupees for prices, the decimals as entered for a
// unit cost). No limit action is written: plan limits change only as part of a plan version (plan_created, plan_edited and
// plan_version_created carry them), so a limit_* code from a newer release gets the readable fallback.
import type { OpsAuditQuery, OpsAuditRow } from "../ops/pg-store.ts";
import { formatRate, formatRupees, rateE4, UNIT_COST_LABELS } from "../ops/costing.ts";
import { KIND_OF_KEY } from "../ops/unit-cost-rates.ts";
import { changeSummary } from "./admin-audit.ts";
import { isRealDay, utcDateTime } from "./ops-format.ts";

export const OPS_AUDIT_PAGE_SIZE = 50;
/** Deeper pages are refused, so the OFFSET stays within the store's limit (OPS_AUDIT_MAX_OFFSET). */
export const MAX_OPS_AUDIT_PAGE = 2000;
export const OPS_AUDIT_PATH = "/ops/audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z][a-z0-9_]{1,63}$/;

export type OpsAuditFilterError = "operator" | "action" | "day" | "order" | "page";

export const OPS_AUDIT_ERRORS: Readonly<Record<OpsAuditFilterError, string>> = {
  operator: "The operator filter was not a known operator id, so it was left out.",
  action: "The action filter was not an action code, so it was left out.",
  day: "A date filter was not a real day written as YYYY-MM-DD, so the dates were left out.",
  order: "The From day was after the To day, so the dates were left out.",
  page: "The page number was not valid, so the first page is shown.",
};

export interface OpsAuditFilters {
  operator: string | null;
  action: string | null;
  from: string | null;
  to: string | null;
  page: number;
  errors: OpsAuditFilterError[];
}

const given = (v: string | undefined): v is string => v !== undefined && v !== "";

export function parseOpsAuditQuery(q: Record<string, string | undefined>): OpsAuditFilters {
  const errors: OpsAuditFilterError[] = [];
  let operator: string | null = null;
  if (given(q.operator)) {
    if (UUID.test(q.operator)) operator = q.operator.toLowerCase();
    else errors.push("operator");
  }
  let action: string | null = null;
  if (given(q.action)) {
    if (ACTION.test(q.action)) action = q.action;
    else errors.push("action");
  }
  let from: string | null = null;
  let to: string | null = null;
  const fromOk = !given(q.from) || isRealDay(q.from);
  const toOk = !given(q.to) || isRealDay(q.to);
  if (!fromOk || !toOk) errors.push("day");
  else {
    from = given(q.from) ? q.from : null;
    to = given(q.to) ? q.to : null;
    if (from !== null && to !== null && from > to) {
      errors.push("order");
      from = null;
      to = null;
    }
  }
  let page = 1;
  if (given(q.page)) {
    const n = /^\d{1,4}$/.test(q.page) ? Number(q.page) : Number.NaN;
    if (Number.isInteger(n) && n >= 1 && n <= MAX_OPS_AUDIT_PAGE) page = n;
    else errors.push("page");
  }
  return { operator, action, from, to, page, errors };
}

/** The store query for the filters: one page of 50. */
export const opsAuditStoreQuery = (f: OpsAuditFilters): OpsAuditQuery => ({
  operatorId: f.operator,
  action: f.action,
  from: f.from,
  to: f.to,
  limit: OPS_AUDIT_PAGE_SIZE,
  offset: (f.page - 1) * OPS_AUDIT_PAGE_SIZE,
});

/** The actions the App writes, in plain words (grep ops_audit in src/ops and db/migrations). */
export const OPS_ACTION_WORDS: Readonly<Record<string, string>> = {
  password_reset_issued: "Password reset link made for a workspace owner",
  charge_added: "Service charge added to a workspace",
  charge_created: "Service charge created",
  charge_edited: "Service charge edited",
  charge_published: "Service charge published",
  charge_retired: "Service charge retired",
  demo_purge_queued: "Demo purge queued",
  operator_added: "Operator added",
  operator_reset: "Operator password or code reset",
  plan_assigned: "Plan assigned to a workspace",
  plan_created: "Plan created",
  plan_edited: "Plan edited",
  plan_published: "Plan published",
  plan_request_closed: "Plan request closed",
  plan_retired: "Plan retired",
  plan_version_created: "New plan version created",
  plans_reordered: "Plan order changed",
  signed_in: "Signed in",
  signed_out: "Signed out",
  unit_cost_added: "Unit cost added",
  // ops_set_live (migration 0040, CR2-R30.1).
  workspace_returned_to_sandbox: "Workspace returned to Sandbox mode",
  workspace_went_live: "Workspace went live",
};

export function opsActionWords(code: string): string {
  if (Object.hasOwn(OPS_ACTION_WORDS, code)) return OPS_ACTION_WORDS[code];
  const words = code.replace(/_+/g, " ").trim();
  return words === "" ? "Change" : words[0].toUpperCase() + words.slice(1);
}

const TARGET_WORDS: Readonly<Record<string, string>> = {
  job: "Job",
  operator: "Operator",
  ops_session: "Operator session",
  workspace: "Workspace",
  plan: "Plan",
  service_charge: "Service charge",
  unit_cost: "Unit cost",
  plan_request: "Plan request",
};
export const opsTargetWords = (kind: string): string => TARGET_WORDS[kind] ?? (kind.replace(/_/g, " ") || "Record");

const objectOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** A plan or charge code as the console accepts it; anything else is left out of the target rather than shown. */
const CODE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const codeIn = (o: Record<string, unknown>, key: string): string | null => {
  const v = o[key];
  return typeof v === "string" && CODE.test(v) ? v : null;
};
const MODEL_CHARS = 40;

/**
 * The target in words, with what the row names: "Plan starter, version 2", "Service charge setup", "Unit cost: AI cost per
 * 1,000 input tokens (model-id)", "Plan request for growth". The after values are read first, then the before values.
 */
export function opsTargetText(kind: string, before: unknown, after: unknown): string {
  const o = { ...(objectOf(before) ?? {}), ...(objectOf(after) ?? {}) };
  const base = opsTargetWords(kind);
  if (kind === "plan") {
    const code = codeIn(o, "code");
    if (!code) return "Plans";
    const v = o.version;
    return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? `${base} ${code}, version ${v}` : `${base} ${code}`;
  }
  if (kind === "service_charge") {
    const code = codeIn(o, "code");
    return code ? `${base} ${code}` : base;
  }
  if (kind === "unit_cost") {
    const key = o.key;
    const unitKind = typeof key === "string" && Object.hasOwn(KIND_OF_KEY, key) ? KIND_OF_KEY[key as keyof typeof KIND_OF_KEY] : null;
    if (!unitKind) return base;
    const model = typeof o.model === "string" && o.model.trim() !== "" ? o.model.trim() : null;
    const shown = model && model.length > MODEL_CHARS ? `${model.slice(0, MODEL_CHARS - 1)}…` : model;
    return `${base}: ${UNIT_COST_LABELS[unitKind]}${shown ? ` (${shown})` : ""}`;
  }
  if (kind === "plan_request") {
    const code = codeIn(o, "requested_plan_code");
    return code ? `${base} for ${code}` : base;
  }
  return base;
}

/** The money fields of the Phase M audit rows, renamed for the summary: whole rupees, or a unit cost with its decimals. */
const MONEY_FIELDS: Readonly<Record<string, { label: string; rate: boolean }>> = {
  price_monthly_inr: { label: "monthly_price", rate: false },
  price_yearly_inr: { label: "yearly_price", rate: false },
  price_inr: { label: "price", rate: false },
  unit_price_inr: { label: "unit_price", rate: false },
  total_inr: { label: "total", rate: false },
  value_inr: { label: "rate", rate: true },
};

/** A money value in ₹ with Indian grouping; a value that is not a valid amount is kept as it was. */
function moneyText(v: unknown, rate: boolean): unknown {
  try {
    if (rate && (typeof v === "string" || typeof v === "number")) return formatRate(rateE4(v));
    const n = typeof v === "string" && /^-?\d{1,13}$/.test(v) ? Number(v) : v;
    if (typeof n === "number" && Number.isSafeInteger(n * 100)) return formatRupees(n * 100);
  } catch {
    // A value the formatters refuse (out of range, malformed) is shown as recorded.
  }
  return v;
}

function withRupees(v: unknown): unknown {
  const o = objectOf(v);
  if (!o) return v;
  return Object.fromEntries(Object.entries(o).map(([k, x]) => (Object.hasOwn(MONEY_FIELDS, k) ? [MONEY_FIELDS[k].label, moneyText(x, MONEY_FIELDS[k].rate)] : [k, x])));
}

/** The before and after summary of an operator row, with money fields in ₹ (CR2-R16.1). */
export const opsChangeSummary = (before: unknown, after: unknown): string => changeSummary(withRupees(before), withRupees(after));

const ref = (id: string | null): string | null => {
  if (id === null) return null;
  const compact = id.replace(/-/g, "");
  return compact.length > 8 ? `…${compact.slice(-8)}` : id;
};

export interface OpsAuditRowView {
  id: string;
  at: string;
  atIso: string;
  operator: string;
  action: string;
  code: string;
  target: string;
  targetRef: string | null;
  summary: string;
}

export interface OpsAuditView {
  rows: OpsAuditRowView[];
  sentence: string;
  errors: string[];
  filters: OpsAuditFilters;
  operatorChoices: { value: string; label: string }[];
  actionChoices: { value: string; label: string }[];
  clearHref: string | null;
  prevHref: string | null;
  nextHref: string | null;
}

/** /ops/audit with the filters and a page, leaving out empty values. */
export function opsAuditHref(f: Pick<OpsAuditFilters, "operator" | "action" | "from" | "to">, page = 1): string {
  const p = new URLSearchParams();
  if (f.operator) p.set("operator", f.operator);
  if (f.action) p.set("action", f.action);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `${OPS_AUDIT_PATH}?${s}` : OPS_AUDIT_PATH;
}

export function opsAuditRowView(r: OpsAuditRow): OpsAuditRowView {
  return {
    id: r.id,
    at: utcDateTime(r.at),
    atIso: r.at.toISOString(),
    operator: r.operatorEmail,
    action: opsActionWords(r.action),
    code: r.action,
    target: opsTargetText(r.targetKind, r.before, r.after),
    targetRef: ref(r.targetId),
    summary: opsChangeSummary(r.before, r.after),
  };
}

export const AUDIT_LOAD_FAILED = "The operator audit could not be loaded right now. Try again in a moment.";

/** `page` null means the read failed. */
export function opsAuditView(
  page: { rows: readonly OpsAuditRow[]; hasMore: boolean } | null,
  choices: { operators: readonly { id: string; email: string }[]; actions: readonly string[] } | null,
  f: OpsAuditFilters,
): OpsAuditView {
  const filtered = f.operator !== null || f.action !== null || f.from !== null || f.to !== null;
  const rows = (page?.rows ?? []).map(opsAuditRowView);
  const operators = [...(choices?.operators ?? [])];
  const actions = [...(choices?.actions ?? [])];
  if (f.action !== null && !actions.includes(f.action)) actions.push(f.action);
  const operatorChoices = [{ value: "", label: "All operators" }, ...operators.map((o) => ({ value: o.id, label: o.email }))];
  if (f.operator !== null && !operators.some((o) => o.id === f.operator)) operatorChoices.push({ value: f.operator, label: "An operator not listed" });
  const actionChoices = [{ value: "", label: "All actions" }, ...actions.sort().map((a) => ({ value: a, label: `${opsActionWords(a)} (${a})` }))];
  const first = (f.page - 1) * OPS_AUDIT_PAGE_SIZE + 1;
  const sentence =
    page === null
      ? AUDIT_LOAD_FAILED
      : rows.length === 0
        ? filtered
          ? "No operator audit rows match these filters."
          : f.page > 1
            ? "There are no rows on this page."
            : "No operator audit rows yet."
        : `Rows ${first} to ${first + rows.length - 1}, newest first${filtered ? ", filtered" : ""}. Times are in UTC.`;
  return {
    rows,
    sentence,
    errors: f.errors.map((e) => OPS_AUDIT_ERRORS[e]),
    filters: f,
    operatorChoices,
    actionChoices,
    clearHref: filtered ? OPS_AUDIT_PATH : null,
    prevHref: f.page > 1 ? opsAuditHref(f, f.page - 1) : null,
    nextHref: page?.hasMore && f.page < MAX_OPS_AUDIT_PAGE ? opsAuditHref(f, f.page + 1) : null,
  };
}
