// The operator console's catalogue and workspace writes (CR-01 tasks 62.1, 63.1, 64.1, 65.1, 65.2; CR1-R55.1, CR1-R55.2,
// CR1-R55.4, CR1-R56.1, CR1-R57.1, CR1-R58.1, CR1-R58.3, CR1-R59.2, CR1-R53.5, CR1-P12; Go live, CR-02 W2-J5, CR2-R30.1). Pure: the store and the logger are
// injected, so every branch is unit tested. Each app/api/ops/<tab>/route.ts checks the origin and the operator session first
// (opsCrossSite, operatorForRoute), reads the form and calls one handler here, like app/api/ops/demo-purge/route.ts.
//   * Every field is read strictly (src/ops/console-forms.ts). A bad field is refused with its own fixed code before the store
//     is called, so nothing is written and no ops_audit row is made.
//   * Each accepted form makes exactly one store write, and each store write makes exactly one ops_audit row in its own
//     transaction (the catalogue writes in src/ops/pg-store.ts, the workspace writes in the ops_ definer functions). A refusal
//     of the store (OpsResult) rolls its transaction back, so it leaves no row either.
//   * The answer is always a 303 back to the tab with a fixed ?notice= or ?error= code; the tab's view maps it to fixed words
//     (src/views/ops-*.ts). Nothing from the form is put in the URL except the Workspaces search, which is checked again here
//     (parseWorkspaceSearch) and only carried back to the search box.
//   * Any other failure is logged (masked) and answers error=failed.
import type { OpsResponse } from "./signin.ts";
import type { OpsRefusal, OpsResult, OpsStore } from "./pg-store.ts";
import {
  CHARGE_KIND_VALUES,
  CHARGE_NOTE_MAX,
  code,
  day,
  DESCRIPTION_MAX,
  features,
  INVALID,
  limits,
  line,
  MODEL_MAX,
  NAME_MAX,
  note,
  oneOf,
  OPERATOR_NOTE_MAX,
  QUANTITY_MAX,
  rate,
  rupees,
  SHARING_VALUES,
  unitCostKey,
  uuid,
  wholeIn,
  type FormFields,
} from "./console-forms.ts";
import { codesInOrder, movedOrder, PLANS_PATH, type PlanError, type PlanNotice } from "../views/ops-plans.ts";
import { LIMITS_PATH, type LimitError, type LimitNotice } from "../views/ops-limits.ts";
import { CHARGES_PATH, type ChargeError, type ChargeNotice } from "../views/ops-charges.ts";
import { UNIT_COSTS_PATH, type UnitCostError, type UnitCostNotice } from "../views/ops-unit-costs.ts";
import { PLAN_REQUESTS_PATH, type RequestError, type RequestNotice } from "../views/ops-plan-requests.ts";
import { parseWorkspaceSearch, workspacesHref, type WorkspaceError, type WorkspaceNotice } from "../views/ops-workspaces.ts";
import { GO_LIVE_REASON_MAX } from "./go-live.ts";
import { issueOwnerResetLink, RESET_FRAGMENT_KEY, type OpsResetStore } from "../platform/auth/reset.ts";

export interface ConsoleActionDeps<K extends keyof OpsStore> {
  /** The ops store (opened lazily, so a pool that cannot connect is a failure like any other). */
  store: () => Promise<Pick<OpsStore, K>>;
  /** A failure, for the log. The error text is masked by the logger and never shown. */
  logFailure: (where: string, e: unknown) => void;
}

const see = (location: string): OpsResponse => ({ status: 303, location, setCookies: [] });

/** A tab's answers: back with a notice or an error code of that tab. */
function answers<N extends string, E extends string>(path: string) {
  return {
    done: (c: N): OpsResponse => see(`${path}?notice=${c}`),
    fail: (c: E): OpsResponse => see(`${path}?error=${c}`),
  };
}

/** The store's refusal as one of the tab's error codes: a named one as itself, "invalid" as bad_request, any other as failed. */
function refusalCode<E extends string>(reason: OpsRefusal, named: readonly E[]): E | "bad_request" | "failed" {
  if (reason === "invalid") return "bad_request";
  return (named as readonly string[]).includes(reason) ? (reason as E) : "failed";
}

/** Runs one handler body: a thrown error is logged and answered with error=failed. */
async function guarded(where: string, log: (where: string, e: unknown) => void, failed: () => OpsResponse, body: () => Promise<OpsResponse>): Promise<OpsResponse> {
  try {
    return await body();
  } catch (e) {
    log(where, e);
    return failed();
  }
}

const settle = <T, E extends string>(r: OpsResult<T>, ok: () => OpsResponse, fail: (c: E | "bad_request" | "failed") => OpsResponse, named: readonly E[]): OpsResponse =>
  r.ok ? ok() : fail(refusalCode(r.reason, named));

// ─── Plans and pricing (/api/ops/plans) ───

type PlanFieldsForm = { name: string; description: string; priceMonthlyInr: number | null; priceYearlyInr: number | null; features: string[] };

/** The plan fields of the create and edit forms, or the error code of the first bad one. */
function planFields(form: FormFields): PlanFieldsForm | PlanError {
  const name = line(form.name, 1, NAME_MAX.plan);
  if (name === INVALID) return "bad_name";
  const description = line(form.description, 0, DESCRIPTION_MAX.plan);
  if (description === INVALID) return "bad_description";
  const monthly = rupees(form.monthly, true);
  const yearly = rupees(form.yearly, true);
  if (monthly === INVALID || yearly === INVALID) return "bad_price";
  const feats = features(form.features);
  if (feats === INVALID) return "bad_features";
  return { name, description, priceMonthlyInr: monthly, priceYearlyInr: yearly, features: feats };
}

const PLAN_REFUSALS = ["duplicate", "draft_exists", "not_draft", "retired", "no_plan", "not_operator"] as const satisfies readonly PlanError[];

export type PlanActionStore = "plans" | "createPlan" | "createDraftVersion" | "editDraft" | "publishPlan" | "retirePlan" | "reorderPlans";

export async function handlePlanAction(deps: ConsoleActionDeps<PlanActionStore>, operatorId: string, form: FormFields): Promise<OpsResponse> {
  const { done, fail } = answers<PlanNotice, PlanError>(PLANS_PATH);
  return guarded("/api/ops/plans", deps.logFailure, () => fail("failed"), async () => {
    switch (form.action) {
      case "create": {
        const c = code(form.code);
        if (c === INVALID) return fail("bad_code");
        const f = planFields(form);
        if (typeof f === "string") return fail(f);
        const store = await deps.store();
        // A new plan goes to the end of the list; "Move up" brings it forward.
        const displayOrder = Math.max(-1, ...(await store.plans()).map((p) => p.displayOrder)) + 1;
        const r = await store.createPlan({ code: c, ...f, displayOrder, limits: {} }, operatorId);
        return settle(r, () => done("plan_created"), fail, PLAN_REFUSALS);
      }
      case "edit": {
        const id = uuid(form.planId);
        if (id === INVALID) return fail("bad_request");
        const f = planFields(form);
        if (typeof f === "string") return fail(f);
        const r = await (await deps.store()).editDraft(id, f, operatorId);
        return settle(r, () => done("draft_saved"), fail, PLAN_REFUSALS);
      }
      case "new_version":
      case "publish":
      case "retire": {
        const id = uuid(form.planId);
        if (id === INVALID) return fail("bad_request");
        const store = await deps.store();
        if (form.action === "new_version") return settle(await store.createDraftVersion(id, operatorId), () => done("draft_created"), fail, PLAN_REFUSALS);
        if (form.action === "publish") return settle(await store.publishPlan(id, operatorId), () => done("plan_published"), fail, PLAN_REFUSALS);
        return settle(await store.retirePlan(id, operatorId), () => done("plan_retired"), fail, PLAN_REFUSALS);
      }
      case "move": {
        const c = code(form.code);
        const direction = oneOf(form.direction, ["up", "down"] as const);
        if (c === INVALID || direction === INVALID) return fail("bad_request");
        const store = await deps.store();
        const codes = codesInOrder(await store.plans());
        if (!codes.includes(c)) return fail("no_plan");
        const next = movedOrder(codes, c, direction);
        if (!next) return fail("at_end");
        return settle(await store.reorderPlans(next, operatorId), () => done("plans_reordered"), fail, PLAN_REFUSALS);
      }
      default:
        return fail("bad_request");
    }
  });
}

// ─── Limits (/api/ops/limits) ───

const LIMIT_REFUSALS = ["not_draft", "no_plan", "not_operator"] as const satisfies readonly LimitError[];

export async function handleLimitsAction(deps: ConsoleActionDeps<"editDraft">, operatorId: string, form: FormFields): Promise<OpsResponse> {
  const { done, fail } = answers<LimitNotice, LimitError>(LIMITS_PATH);
  return guarded("/api/ops/limits", deps.logFailure, () => fail("failed"), async () => {
    const id = uuid(form.planId);
    if (id === INVALID || form.action !== "save") return fail("bad_request");
    const l = limits(form);
    if (l === INVALID) return fail("bad_limit");
    if (Object.keys(l).length === 0) return fail("no_change");
    return settle(await (await deps.store()).editDraft(id, { limits: l }, operatorId), () => done("limits_saved"), fail, LIMIT_REFUSALS);
  });
}

// ─── Service charges (/api/ops/service-charges) ───

type ChargeFieldsForm = { name: string; description: string; kind: (typeof CHARGE_KIND_VALUES)[number]; priceInr: number | null };

function chargeFields(form: FormFields): ChargeFieldsForm | ChargeError {
  const name = line(form.name, 1, NAME_MAX.charge);
  if (name === INVALID) return "bad_name";
  const description = line(form.description, 0, DESCRIPTION_MAX.charge);
  if (description === INVALID) return "bad_description";
  const kind = oneOf(form.kind, CHARGE_KIND_VALUES);
  if (kind === INVALID) return "bad_kind";
  const price = rupees(form.price, true);
  if (price === INVALID) return "bad_price";
  return { name, description, kind, priceInr: price };
}

const CHARGE_REFUSALS = ["duplicate", "no_price", "not_draft", "retired", "no_charge", "not_operator"] as const satisfies readonly ChargeError[];

export type ChargeActionStore = "createCharge" | "editCharge" | "publishCharge" | "retireCharge";

export async function handleChargeAction(deps: ConsoleActionDeps<ChargeActionStore>, operatorId: string, form: FormFields): Promise<OpsResponse> {
  const { done, fail } = answers<ChargeNotice, ChargeError>(CHARGES_PATH);
  return guarded("/api/ops/service-charges", deps.logFailure, () => fail("failed"), async () => {
    switch (form.action) {
      case "create": {
        const c = code(form.code);
        if (c === INVALID) return fail("bad_code");
        const f = chargeFields(form);
        if (typeof f === "string") return fail(f);
        return settle(await (await deps.store()).createCharge({ code: c, ...f }, operatorId), () => done("charge_created"), fail, CHARGE_REFUSALS);
      }
      case "edit": {
        const id = uuid(form.chargeId);
        if (id === INVALID) return fail("bad_request");
        const f = chargeFields(form);
        if (typeof f === "string") return fail(f);
        return settle(await (await deps.store()).editCharge(id, f, operatorId), () => done("charge_saved"), fail, CHARGE_REFUSALS);
      }
      case "publish":
      case "retire": {
        const id = uuid(form.chargeId);
        if (id === INVALID) return fail("bad_request");
        const store = await deps.store();
        if (form.action === "publish") return settle(await store.publishCharge(id, operatorId), () => done("charge_published"), fail, CHARGE_REFUSALS);
        return settle(await store.retireCharge(id, operatorId), () => done("charge_retired"), fail, CHARGE_REFUSALS);
      }
      default:
        return fail("bad_request");
    }
  });
}

// ─── Unit costs (/api/ops/unit-costs) ───

const UNIT_COST_REFUSALS = ["duplicate", "not_operator"] as const satisfies readonly UnitCostError[];

export async function handleUnitCostAction(deps: ConsoleActionDeps<"addUnitCost">, operatorId: string, form: FormFields): Promise<OpsResponse> {
  const { done, fail } = answers<UnitCostNotice, UnitCostError>(UNIT_COSTS_PATH);
  return guarded("/api/ops/unit-costs", deps.logFailure, () => fail("failed"), async () => {
    if (form.action !== "add") return fail("bad_request");
    const key = unitCostKey(form.key);
    if (key === INVALID) return fail("bad_key");
    const ai = key === "ai_input_per_1k_tokens" || key === "ai_output_per_1k_tokens";
    const rawModel = (form.model ?? "").trim();
    const model = ai ? line(form.model, 1, MODEL_MAX) : rawModel === "" ? null : INVALID;
    if (model === INVALID) return fail("bad_model");
    const value = rate(form.value);
    if (value === INVALID) return fail("bad_rate");
    const effectiveFrom = day(form.effectiveFrom);
    if (effectiveFrom === INVALID) return fail("bad_day");
    const rawSharing = form.sharing ?? "";
    const sharing = key === "fixed_monthly" ? oneOf(rawSharing, SHARING_VALUES) : rawSharing === "" ? null : INVALID;
    if (sharing === INVALID) return fail("bad_sharing");
    const r = await (await deps.store()).addUnitCost({ key, model, valueInr: value, effectiveFrom, sharing }, operatorId);
    return settle(r, () => done("unit_cost_added"), fail, UNIT_COST_REFUSALS);
  });
}

// ─── Workspaces: assign a plan, add a service charge, Go live and Return to sandbox (/api/ops/workspaces) ───

const WORKSPACE_REFUSALS = [
  "no_workspace", "no_plan", "not_published", "same_plan", "no_charge", "bad_quantity", "bad_note", "not_operator",
  "bad_reason", "demo_copy", "already_live", "already_sandbox", "checks_open",
] as const satisfies readonly WorkspaceError[];

export async function handleWorkspaceAction(
  deps: ConsoleActionDeps<"assignPlan" | "addCharge" | "setLive"> & { resetStore?: () => Promise<OpsResetStore> },
  operatorId: string,
  form: FormFields,
): Promise<OpsResponse> {
  // The search the operator came from, checked again; a bad one is dropped rather than carried.
  const q = parseWorkspaceSearch(form.q).q;
  const done = (c: WorkspaceNotice): OpsResponse => see(workspacesHref({ q, notice: c }));
  const fail = (c: WorkspaceError): OpsResponse => see(workspacesHref({ q, error: c }));
  return guarded("/api/ops/workspaces", deps.logFailure, () => fail("failed"), async () => {
    const ws = uuid(form.workspaceId);
    if (ws === INVALID) return fail("bad_request");
    if (form.action === "assign") {
      const plan = uuid(form.planId);
      if (plan === INVALID) return fail("no_plan");
      return settle(await (await deps.store()).assignPlan(ws, plan, operatorId), () => done("plan_assigned"), fail, WORKSPACE_REFUSALS);
    }
    if (form.action === "add_charge") {
      const charge = code(form.chargeCode);
      if (charge === INVALID) return fail("no_charge");
      const quantity = wholeIn(form.quantity, 1, QUANTITY_MAX);
      if (quantity === INVALID) return fail("bad_quantity");
      const n = note(form.note, CHARGE_NOTE_MAX);
      if (n === INVALID) return fail("bad_note");
      return settle(await (await deps.store()).addCharge(ws, charge, quantity, n, operatorId), () => done("charge_added"), fail, WORKSPACE_REFUSALS);
    }
    if (form.action === "go_live" || form.action === "return_to_sandbox") {
      // CR2-R30.1: a reason is required both ways. The checks are enforced by ops_set_live (checks_open).
      const reason = note(form.reason, GO_LIVE_REASON_MAX);
      if (reason === INVALID || reason === null) return fail("bad_reason");
      const live = form.action === "go_live";
      return settle(await (await deps.store()).setLive(ws, live, reason, operatorId), () => done(live ? "went_live" : "returned_to_sandbox"), fail, WORKSPACE_REFUSALS);
    }
    if (form.action === "reset_link" && deps.resetStore) {
      // CR2-R18.2 (W2-A6): one ops_audit row in ops_issue_owner_reset; the token goes once, in the fragment, to the copy island.
      const r = await issueOwnerResetLink(await deps.resetStore(), operatorId, { workspaceId: ws, email: form.email });
      return r.ok ? see(`${workspacesHref({ q, notice: "reset_link" })}#${RESET_FRAGMENT_KEY}=${r.token}`) : fail(r.code);
    }
    return fail("bad_request");
  });
}

// ─── Plan requests: mark done or declined (/api/ops/plan-requests) ───

const REQUEST_REFUSALS = ["bad_status", "bad_note", "no_request", "not_open", "not_operator"] as const satisfies readonly RequestError[];

export async function handlePlanRequestAction(deps: ConsoleActionDeps<"closePlanRequest">, operatorId: string, form: FormFields): Promise<OpsResponse> {
  const { done, fail } = answers<RequestNotice, RequestError>(PLAN_REQUESTS_PATH);
  return guarded("/api/ops/plan-requests", deps.logFailure, () => fail("failed"), async () => {
    const id = uuid(form.requestId);
    if (id === INVALID) return fail("bad_request");
    const status = oneOf(form.status, ["done", "declined"] as const);
    if (status === INVALID) return fail("bad_status");
    const n = note(form.note, OPERATOR_NOTE_MAX);
    if (n === INVALID) return fail("bad_note");
    const r = await (await deps.store()).closePlanRequest(id, status, n, operatorId);
    return settle(r, () => done(status === "done" ? "request_done" : "request_declined"), fail, REQUEST_REFUSALS);
  });
}
