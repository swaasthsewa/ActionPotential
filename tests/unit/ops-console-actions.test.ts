// CR-01 tasks 62.1, 63.1, 64.1, 65.1 and 65.2 (CR1-R55.1, CR1-R55.2, CR1-R55.4, CR1-R56.1, CR1-R57.1, CR1-R58.1, CR1-R58.3,
// CR1-R59.2, CR1-R53.5, CR1-P12): the operator console's write handlers (src/ops/console-actions.ts) and their form readers
// (src/ops/console-forms.ts), with a fake store. Every bad field is refused with its own fixed code before the store is called
// (so no write and no ops_audit row); an accepted form makes exactly one store write; a store refusal maps to a fixed code; a
// thrown error is logged and answers error=failed. Every answer is a 303 back to the tab, and every code has fixed words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleChargeAction, handleLimitsAction, handlePlanAction, handlePlanRequestAction, handleUnitCostAction, handleWorkspaceAction } from "../../src/ops/console-actions.ts";
import { day, features, INVALID, limitFieldNames, limits, line, note, rate, rupees, wholeIn } from "../../src/ops/console-forms.ts";
import type { OpsPlanVersion, OpsRefusal, OpsResult, OpsStore } from "../../src/ops/pg-store.ts";
import type { OpsResponse } from "../../src/ops/signin.ts";
import { PLAN_ERRORS, PLAN_NOTICES } from "../../src/views/ops-plans.ts";
import { LIMIT_ERRORS, LIMIT_NOTICES } from "../../src/views/ops-limits.ts";
import { CHARGE_ERRORS, CHARGE_NOTICES } from "../../src/views/ops-charges.ts";
import { UNIT_COST_ERRORS, UNIT_COST_NOTICES } from "../../src/views/ops-unit-costs.ts";
import { REQUEST_ERRORS, REQUEST_NOTICES } from "../../src/views/ops-plan-requests.ts";
import { WORKSPACE_ERRORS, WORKSPACE_NOTICES } from "../../src/views/ops-workspaces.ts";

const OP = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const WS = "33333333-3333-4333-8333-333333333333";

interface Call {
  method: string;
  args: unknown[];
}

/** A fake store: records every call, answers ok (or the refusal set for a method), and lists `plans` for plans(). */
function fakeStore(opts: { refuse?: Partial<Record<keyof OpsStore, OpsRefusal>>; plans?: Partial<OpsPlanVersion>[]; throws?: boolean } = {}) {
  const calls: Call[] = [];
  const answer = (method: keyof OpsStore, value: unknown): Promise<OpsResult<unknown>> => {
    if (opts.throws) return Promise.reject(new Error("the pool is down"));
    const reason = opts.refuse?.[method];
    return Promise.resolve(reason ? { ok: false, reason } : { ok: true, value });
  };
  const record =
    (method: keyof OpsStore) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      return answer(method, { id: ID });
    };
  const store = {
    plans: async () => (opts.plans ?? []) as OpsPlanVersion[],
    createPlan: record("createPlan"),
    createDraftVersion: record("createDraftVersion"),
    editDraft: record("editDraft"),
    publishPlan: record("publishPlan"),
    retirePlan: record("retirePlan"),
    reorderPlans: record("reorderPlans"),
    createCharge: record("createCharge"),
    editCharge: record("editCharge"),
    publishCharge: record("publishCharge"),
    retireCharge: record("retireCharge"),
    addUnitCost: record("addUnitCost"),
    assignPlan: record("assignPlan"),
    addCharge: record("addCharge"),
    closePlanRequest: record("closePlanRequest"),
    setLive: record("setLive"),
  };
  const logged: string[] = [];
  return { deps: { store: async () => store as unknown as OpsStore, logFailure: (where: string) => logged.push(where) }, calls, logged };
}

const where = (r: OpsResponse): string => {
  assert.equal(r.status, 303);
  return r.status === 303 ? r.location : "";
};

const PLAN_FORM = { name: "Starter", description: "One person at a few events.", monthly: "999", yearly: "9990", features: "Expo Mode\n\n  Kiro Lab  \n" };

test("plans: create reads every field strictly and makes one createPlan at the end of the display order, with no limits", async () => {
  const f = fakeStore({ plans: [{ code: "demo", displayOrder: 0 }, { code: "growth", displayOrder: 4 }] });
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "create", code: "starter_two", ...PLAN_FORM })), "/ops/plans?notice=plan_created");
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0], {
    method: "createPlan",
    args: [{ code: "starter_two", name: "Starter", description: "One person at a few events.", priceMonthlyInr: 999, priceYearlyInr: 9990, features: ["Expo Mode", "Kiro Lab"], displayOrder: 5, limits: {} }, OP],
  });
  // Blank prices are "no price".
  const g = fakeStore();
  await handlePlanAction(g.deps, OP, { action: "create", code: "custom_x", ...PLAN_FORM, monthly: "", yearly: " " });
  assert.deepEqual((g.calls[0]?.args[0] as { priceMonthlyInr: unknown; priceYearlyInr: unknown; displayOrder: number }).priceMonthlyInr, null);
  assert.equal((g.calls[0]?.args[0] as { displayOrder: number }).displayOrder, 0);
});

test("plans: each bad field has its own code and calls no write", async () => {
  const cases: [Record<string, string>, keyof typeof PLAN_ERRORS][] = [
    [{ code: "Starter" }, "bad_code"],
    [{ code: "s" }, "bad_code"],
    [{ code: "starter", name: "" }, "bad_name"],
    [{ code: "starter", name: "x".repeat(61) }, "bad_name"],
    [{ code: "starter", name: "Bad\u0007name" }, "bad_name"],
    [{ code: "starter", description: "y".repeat(201) }, "bad_description"],
    [{ code: "starter", monthly: "1,499" }, "bad_price"],
    [{ code: "starter", monthly: "99.50" }, "bad_price"],
    [{ code: "starter", yearly: "-1" }, "bad_price"],
    [{ code: "starter", monthly: "1234567890" }, "bad_price"],
    [{ code: "starter", features: Array.from({ length: 13 }, (_, i) => `f${i}`).join("\n") }, "bad_features"],
    [{ code: "starter", features: "z".repeat(121) }, "bad_features"],
  ];
  for (const [over, code] of cases) {
    const f = fakeStore();
    assert.equal(where(await handlePlanAction(f.deps, OP, { action: "create", ...PLAN_FORM, ...over })), `/ops/plans?error=${code}`, JSON.stringify(over));
    assert.equal(f.calls.length, 0);
  }
  const f = fakeStore();
  for (const form of [{}, { action: "drop" }, { action: "publish", planId: "not-a-uuid" }, { action: "edit", planId: "x", ...PLAN_FORM }, { action: "move", code: "starter", direction: "left" }]) {
    assert.equal(where(await handlePlanAction(f.deps, OP, form)), "/ops/plans?error=bad_request", JSON.stringify(form));
  }
  assert.equal(f.calls.length, 0);
});

test("plans: edit, new version, publish and retire each make one write; refusals map to fixed codes", async () => {
  const f = fakeStore();
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "edit", planId: ID, ...PLAN_FORM })), "/ops/plans?notice=draft_saved");
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "new_version", planId: ID })), "/ops/plans?notice=draft_created");
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "publish", planId: ID })), "/ops/plans?notice=plan_published");
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "retire", planId: ID })), "/ops/plans?notice=plan_retired");
  assert.deepEqual(
    f.calls.map((c) => c.method),
    ["editDraft", "createDraftVersion", "publishPlan", "retirePlan"],
  );
  for (const [method, reason, code] of [
    ["createDraftVersion", "draft_exists", "draft_exists"],
    ["publishPlan", "not_draft", "not_draft"],
    ["retirePlan", "retired", "retired"],
    ["publishPlan", "not_operator", "not_operator"],
    ["publishPlan", "invalid", "bad_request"],
    ["publishPlan", "no_price", "failed"],
  ] as const) {
    const g = fakeStore({ refuse: { [method]: reason } });
    const action = method === "createDraftVersion" ? "new_version" : method === "publishPlan" ? "publish" : "retire";
    assert.equal(where(await handlePlanAction(g.deps, OP, { action, planId: ID })), `/ops/plans?error=${code}`, `${method} ${reason}`);
  }
  const dup = fakeStore({ refuse: { createPlan: "duplicate" } });
  assert.equal(where(await handlePlanAction(dup.deps, OP, { action: "create", code: "starter", ...PLAN_FORM })), "/ops/plans?error=duplicate");
});

test("plans: move swaps a code with its neighbour in display order; at either end it is refused without a write", async () => {
  const plans = [
    { code: "demo", displayOrder: 0 },
    { code: "starter", displayOrder: 1 },
    { code: "starter", displayOrder: 1 },
    { code: "growth", displayOrder: 2 },
  ];
  const f = fakeStore({ plans });
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "move", code: "growth", direction: "up" })), "/ops/plans?notice=plans_reordered");
  assert.deepEqual(f.calls[0], { method: "reorderPlans", args: [["demo", "growth", "starter"], OP] });
  const g = fakeStore({ plans });
  assert.equal(where(await handlePlanAction(g.deps, OP, { action: "move", code: "demo", direction: "up" })), "/ops/plans?error=at_end");
  assert.equal(where(await handlePlanAction(g.deps, OP, { action: "move", code: "growth", direction: "down" })), "/ops/plans?error=at_end");
  assert.equal(where(await handlePlanAction(g.deps, OP, { action: "move", code: "gone", direction: "down" })), "/ops/plans?error=no_plan");
  assert.equal(g.calls.length, 0);
});

test("limits: a draft's values and modes are saved in one edit; blank keys are left out; bad values are refused", async () => {
  const form: Record<string, string> = { action: "save", planId: ID };
  form[limitFieldNames("members").value] = "5";
  form[limitFieldNames("members").mode] = "hard";
  form[limitFieldNames("captures_month").value] = " 500 ";
  form[limitFieldNames("captures_month").mode] = "soft";
  form[limitFieldNames("storage_mb").value] = "";
  form[limitFieldNames("storage_mb").mode] = "soft";
  const f = fakeStore();
  assert.equal(where(await handleLimitsAction(f.deps, OP, form)), "/ops/limits?notice=limits_saved");
  assert.deepEqual(f.calls, [{ method: "editDraft", args: [ID, { limits: { members: { value: 5, mode: "hard" }, captures_month: { value: 500, mode: "soft" } } }, OP] }]);
  for (const [value, mode] of [["-1", "hard"], ["1.5", "hard"], ["1e3", "hard"], ["1234567890123", "hard"], ["5", "medium"], ["5", ""]]) {
    const g = fakeStore();
    const bad = { action: "save", planId: ID, [limitFieldNames("members").value]: value, [limitFieldNames("members").mode]: mode };
    assert.equal(where(await handleLimitsAction(g.deps, OP, bad)), "/ops/limits?error=bad_limit", `${value} ${mode}`);
    assert.equal(g.calls.length, 0);
  }
  const g = fakeStore();
  assert.equal(where(await handleLimitsAction(g.deps, OP, { action: "save", planId: ID })), "/ops/limits?error=no_change");
  assert.equal(where(await handleLimitsAction(g.deps, OP, { action: "save", planId: "nope" })), "/ops/limits?error=bad_request");
  assert.equal(g.calls.length, 0);
  const refused = fakeStore({ refuse: { editDraft: "not_draft" } });
  assert.equal(where(await handleLimitsAction(refused.deps, OP, form)), "/ops/limits?error=not_draft");
  // 0 is a value: a key at 0 blocks every hard use.
  const zero = fakeStore();
  await handleLimitsAction(zero.deps, OP, { action: "save", planId: ID, [limitFieldNames("imports_month").value]: "0", [limitFieldNames("imports_month").mode]: "hard" });
  assert.deepEqual((zero.calls[0]?.args[1] as { limits: unknown }).limits, { imports_month: { value: 0, mode: "hard" } });
});

test("service charges: create, edit, publish and retire, with strict fields and fixed refusals", async () => {
  const f = fakeStore();
  const fields = { name: "Booth kit", description: "A printed QR standee.", kind: "per_event", price: "2500" };
  assert.equal(where(await handleChargeAction(f.deps, OP, { action: "create", code: "booth_kit_two", ...fields })), "/ops/service-charges?notice=charge_created");
  assert.equal(where(await handleChargeAction(f.deps, OP, { action: "edit", chargeId: ID, ...fields, price: "" })), "/ops/service-charges?notice=charge_saved");
  assert.equal(where(await handleChargeAction(f.deps, OP, { action: "publish", chargeId: ID })), "/ops/service-charges?notice=charge_published");
  assert.equal(where(await handleChargeAction(f.deps, OP, { action: "retire", chargeId: ID })), "/ops/service-charges?notice=charge_retired");
  assert.deepEqual(f.calls[0], { method: "createCharge", args: [{ code: "booth_kit_two", name: "Booth kit", description: "A printed QR standee.", kind: "per_event", priceInr: 2500 }, OP] });
  assert.deepEqual(f.calls[1], { method: "editCharge", args: [ID, { name: "Booth kit", description: "A printed QR standee.", kind: "per_event", priceInr: null }, OP] });
  for (const [over, code] of [
    [{ code: "Booth" }, "bad_code"],
    [{ name: "" }, "bad_name"],
    [{ description: "d".repeat(301) }, "bad_description"],
    [{ kind: "weekly" }, "bad_kind"],
    [{ price: "2,500" }, "bad_price"],
  ] as const) {
    const g = fakeStore();
    const form: Record<string, string> = Object.assign({ action: "create", code: "booth" }, fields, over);
    assert.equal(where(await handleChargeAction(g.deps, OP, form)), `/ops/service-charges?error=${code}`);
    assert.equal(g.calls.length, 0);
  }
  const noPrice = fakeStore({ refuse: { publishCharge: "no_price" } });
  assert.equal(where(await handleChargeAction(noPrice.deps, OP, { action: "publish", chargeId: ID })), "/ops/service-charges?error=no_price");
});

test("unit costs: the key decides whether a model and a sharing rule are needed; rates and days are strict", async () => {
  const f = fakeStore();
  const ok = [
    [{ key: "ai_input_per_1k_tokens", model: " anthropic.claude ", value: "0.025", effectiveFrom: "2026-12-01", sharing: "" }, { key: "ai_input_per_1k_tokens", model: "anthropic.claude", valueInr: 0.025, effectiveFrom: "2026-12-01", sharing: null }],
    [{ key: "storage_per_gb_month", model: "", value: "2", effectiveFrom: "2026-12-01" }, { key: "storage_per_gb_month", model: null, valueInr: 2, effectiveFrom: "2026-12-01", sharing: null }],
    [{ key: "fixed_monthly", value: "15000.5", effectiveFrom: "2026-12-01", sharing: "usage" }, { key: "fixed_monthly", model: null, valueInr: 15000.5, effectiveFrom: "2026-12-01", sharing: "usage" }],
  ] as const;
  for (const [form, expected] of ok) {
    assert.equal(where(await handleUnitCostAction(f.deps, OP, { action: "add", ...form })), "/ops/unit-costs?notice=unit_cost_added");
    assert.deepEqual(f.calls.at(-1), { method: "addUnitCost", args: [expected, OP] });
  }
  const base = { action: "add", key: "storage_per_gb_month", value: "2", effectiveFrom: "2026-12-01" };
  for (const [over, code] of [
    [{ key: "electricity" }, "bad_key"],
    [{ key: "ai_output_per_1k_tokens", model: "" }, "bad_model"],
    [{ model: "anthropic.claude" }, "bad_model"],
    [{ value: "0.00001" }, "bad_rate"],
    [{ value: "1,000" }, "bad_rate"],
    [{ value: "-2" }, "bad_rate"],
    [{ effectiveFrom: "2026-02-30" }, "bad_day"],
    [{ effectiveFrom: "1999-12-31" }, "bad_day"],
    [{ sharing: "even" }, "bad_sharing"],
    [{ key: "fixed_monthly", sharing: "" }, "bad_sharing"],
    [{ key: "fixed_monthly", sharing: "half" }, "bad_sharing"],
  ] as const) {
    const g = fakeStore();
    assert.equal(where(await handleUnitCostAction(g.deps, OP, { ...base, ...over })), `/ops/unit-costs?error=${code}`, JSON.stringify(over));
    assert.equal(g.calls.length, 0);
  }
  const dup = fakeStore({ refuse: { addUnitCost: "duplicate" } });
  assert.equal(where(await handleUnitCostAction(dup.deps, OP, base)), "/ops/unit-costs?error=duplicate");
});

test("workspaces: assign a plan and add a charge, each one definer call; the search is carried back only when valid", async () => {
  const f = fakeStore();
  assert.equal(where(await handleWorkspaceAction(f.deps, OP, { action: "assign", workspaceId: WS, planId: ID, q: "Asha & co" })), "/ops/workspaces?q=Asha+%26+co&notice=plan_assigned");
  assert.equal(
    where(await handleWorkspaceAction(f.deps, OP, { action: "add_charge", workspaceId: WS, chargeCode: "onboarding", quantity: "2", note: " Set-up day\r\nin Pune " })),
    "/ops/workspaces?notice=charge_added",
  );
  assert.deepEqual(f.calls, [
    { method: "assignPlan", args: [WS, ID, OP] },
    { method: "addCharge", args: [WS, "onboarding", 2, "Set-up day\nin Pune", OP] },
  ]);
  for (const [form, code] of [
    [{ action: "assign", workspaceId: "nope", planId: ID }, "bad_request"],
    [{ action: "assign", workspaceId: WS, planId: "" }, "no_plan"],
    [{ action: "add_charge", workspaceId: WS, chargeCode: "On boarding", quantity: "1" }, "no_charge"],
    [{ action: "add_charge", workspaceId: WS, chargeCode: "onboarding", quantity: "0" }, "bad_quantity"],
    [{ action: "add_charge", workspaceId: WS, chargeCode: "onboarding", quantity: "1001" }, "bad_quantity"],
    [{ action: "add_charge", workspaceId: WS, chargeCode: "onboarding", quantity: "1.5" }, "bad_quantity"],
    [{ action: "add_charge", workspaceId: WS, chargeCode: "onboarding", quantity: "1", note: "n".repeat(301) }, "bad_note"],
    [{ action: "rename", workspaceId: WS }, "bad_request"],
  ] as const) {
    const g = fakeStore();
    assert.equal(where(await handleWorkspaceAction(g.deps, OP, { ...form, q: "x".repeat(61) })), `/ops/workspaces?error=${code}`, JSON.stringify(form));
    assert.equal(g.calls.length, 0);
  }
  for (const reason of ["same_plan", "not_published", "no_workspace"] as const) {
    const g = fakeStore({ refuse: { assignPlan: reason } });
    assert.equal(where(await handleWorkspaceAction(g.deps, OP, { action: "assign", workspaceId: WS, planId: ID })), `/ops/workspaces?error=${reason}`);
  }
});

test("CR2-R30.1: Go live and Return to sandbox need a reason, make one store write each, and map refusals to fixed codes", async () => {
  const f = fakeStore();
  assert.equal(where(await handleWorkspaceAction(f.deps, OP, { action: "go_live", workspaceId: WS, reason: " Checks met.\r\nPlan Starter. ", q: "Asha" })), "/ops/workspaces?q=Asha&notice=went_live");
  assert.equal(where(await handleWorkspaceAction(f.deps, OP, { action: "return_to_sandbox", workspaceId: WS, reason: "Owner asked to pause." })), "/ops/workspaces?notice=returned_to_sandbox");
  assert.deepEqual(f.calls, [
    { method: "setLive", args: [WS, true, "Checks met.\nPlan Starter.", OP] },
    { method: "setLive", args: [WS, false, "Owner asked to pause.", OP] },
  ]);
  for (const form of [
    { action: "go_live", workspaceId: WS },
    { action: "go_live", workspaceId: WS, reason: "   " },
    { action: "return_to_sandbox", workspaceId: WS, reason: "r".repeat(501) },
    { action: "go_live", workspaceId: WS, reason: "bad\u0000text" },
  ]) {
    const g = fakeStore();
    assert.equal(where(await handleWorkspaceAction(g.deps, OP, form)), "/ops/workspaces?error=bad_reason", JSON.stringify(form));
    assert.equal(g.calls.length, 0, "no write without a reason");
  }
  for (const reason of ["checks_open", "demo_copy", "already_live", "already_sandbox", "no_workspace", "not_operator", "bad_reason"] as const) {
    const g = fakeStore({ refuse: { setLive: reason } });
    assert.equal(where(await handleWorkspaceAction(g.deps, OP, { action: "go_live", workspaceId: WS, reason: "Checks met." })), `/ops/workspaces?error=${reason}`);
    assert.ok(Object.hasOwn(WORKSPACE_ERRORS, reason), reason);
  }
  for (const n of ["went_live", "returned_to_sandbox"] as const) assert.ok(WORKSPACE_NOTICES[n].length > 0);
});

test("plan requests: mark done or declined with an optional note; bad input and refusals are fixed codes", async () => {
  const f = fakeStore();
  assert.equal(where(await handlePlanRequestAction(f.deps, OP, { requestId: ID, status: "done", note: "Moved to Growth." })), "/ops/plan-requests?notice=request_done");
  assert.equal(where(await handlePlanRequestAction(f.deps, OP, { requestId: ID, status: "declined", note: "  " })), "/ops/plan-requests?notice=request_declined");
  assert.deepEqual(f.calls, [
    { method: "closePlanRequest", args: [ID, "done", "Moved to Growth.", OP] },
    { method: "closePlanRequest", args: [ID, "declined", null, OP] },
  ]);
  const g = fakeStore();
  assert.equal(where(await handlePlanRequestAction(g.deps, OP, { requestId: "x", status: "done" })), "/ops/plan-requests?error=bad_request");
  assert.equal(where(await handlePlanRequestAction(g.deps, OP, { requestId: ID, status: "open" })), "/ops/plan-requests?error=bad_status");
  assert.equal(where(await handlePlanRequestAction(g.deps, OP, { requestId: ID, status: "done", note: "n".repeat(1001) })), "/ops/plan-requests?error=bad_note");
  assert.equal(g.calls.length, 0);
  const closed = fakeStore({ refuse: { closePlanRequest: "not_open" } });
  assert.equal(where(await handlePlanRequestAction(closed.deps, OP, { requestId: ID, status: "done" })), "/ops/plan-requests?error=not_open");
});

test("a thrown error is logged and answered with error=failed on every tab", async () => {
  const f = fakeStore({ throws: true });
  assert.equal(where(await handlePlanAction(f.deps, OP, { action: "publish", planId: ID })), "/ops/plans?error=failed");
  assert.equal(where(await handleChargeAction(f.deps, OP, { action: "publish", chargeId: ID })), "/ops/service-charges?error=failed");
  assert.equal(where(await handleUnitCostAction(f.deps, OP, { action: "add", key: "storage_per_gb_month", value: "1", effectiveFrom: "2026-12-01" })), "/ops/unit-costs?error=failed");
  assert.equal(where(await handleWorkspaceAction(f.deps, OP, { action: "assign", workspaceId: WS, planId: ID })), "/ops/workspaces?error=failed");
  assert.equal(where(await handlePlanRequestAction(f.deps, OP, { requestId: ID, status: "done" })), "/ops/plan-requests?error=failed");
  assert.equal(where(await handleLimitsAction(f.deps, OP, { action: "save", planId: ID, [limitFieldNames("members").value]: "1", [limitFieldNames("members").mode]: "hard" })), "/ops/limits?error=failed");
  assert.deepEqual(f.logged, ["/api/ops/plans", "/api/ops/service-charges", "/api/ops/unit-costs", "/api/ops/workspaces", "/api/ops/plan-requests", "/api/ops/limits"]);
});

test("every code a handler can answer has fixed words on its tab, in plain sentences with no exclamation marks", () => {
  const maps = [PLAN_ERRORS, PLAN_NOTICES, LIMIT_ERRORS, LIMIT_NOTICES, CHARGE_ERRORS, CHARGE_NOTICES, UNIT_COST_ERRORS, UNIT_COST_NOTICES, REQUEST_ERRORS, REQUEST_NOTICES, WORKSPACE_ERRORS, WORKSPACE_NOTICES];
  for (const m of maps) for (const [code, text] of Object.entries(m)) assert.ok(/^[A-Z]/.test(text) && text.endsWith(".") && !text.includes("!"), `${code}: ${text}`);
  for (const m of [PLAN_ERRORS, LIMIT_ERRORS, CHARGE_ERRORS, UNIT_COST_ERRORS, REQUEST_ERRORS, WORKSPACE_ERRORS]) for (const c of ["bad_request", "not_operator", "failed"]) assert.ok(Object.hasOwn(m, c), c);
});

test("form readers: strict text, notes, features, rupees, whole numbers, rates, days and limits", () => {
  assert.equal(line("  Starter ", 1, 60), "Starter");
  assert.equal(line(undefined, 0, 60), "");
  assert.equal(line(undefined, 1, 60), INVALID);
  assert.equal(line("tab\there", 1, 60), INVALID);
  assert.equal(note("", 10), null);
  assert.equal(note("a\r\nb", 10), "a\nb");
  assert.equal(note("12345678901", 10), INVALID);
  assert.equal(note("bell\u0007", 10), INVALID);
  assert.deepEqual(features("a\r\n\r\nb\rc"), ["a", "b", "c"]);
  assert.deepEqual(features(undefined), []);
  assert.equal(rupees("", true), null);
  assert.equal(rupees("", false), INVALID);
  assert.equal(rupees("0", false), 0);
  assert.equal(rupees("+5", true), INVALID);
  assert.equal(wholeIn("1000", 1, 1000), 1000);
  assert.equal(wholeIn("01", 1, 1000), 1);
  assert.equal(wholeIn(" ", 1, 1000), INVALID);
  assert.equal(rate("0.0025"), 0.0025);
  assert.equal(rate("12345678901"), INVALID);
  assert.equal(rate(".5"), INVALID);
  assert.equal(day("2028-02-29"), "2028-02-29");
  assert.equal(day("2027-02-29"), INVALID);
  assert.equal(day("2100-01-01"), INVALID);
  const names = limitFieldNames("ai_tokens_day");
  assert.deepEqual(names, { value: "limit_ai_tokens_day_value", mode: "limit_ai_tokens_day_mode" });
  assert.deepEqual(limits({ [names.value]: "50000", [names.mode]: "hard" }), { ai_tokens_day: { value: 50000, mode: "hard" } });
  assert.deepEqual(limits({}), {});
});
