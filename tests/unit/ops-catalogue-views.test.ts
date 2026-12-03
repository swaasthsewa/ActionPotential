// CR-01 tasks 62.1, 63.1, 64.1, 65.1 and 65.2 (CR1-R55.1, CR1-R55.2, CR1-R56.1, CR1-R56.7, CR1-R57.1, CR1-R57.3, CR1-R58.1,
// CR1-R59.2): the view-models of the Plans and pricing, Limits, Unit costs, Service charges and Plan requests tabs, the mapping
// from unit_costs rows to the costing rates (with the config fallback for AI), and the console's rupee formatting.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { OpsPlanRequest, OpsPlanVersion, OpsServiceCharge, OpsUnitCost } from "../../src/ops/pg-store.ts";
import { codesInOrder, movedOrder, PLAN_ERRORS, PLAN_NOTICES, plansView } from "../../src/views/ops-plans.ts";
import { limitsView, SUGGESTED_MODE } from "../../src/views/ops-limits.ts";
import { unitCostsView, UNIT_COST_NOTICES } from "../../src/views/ops-unit-costs.ts";
import { chargesView } from "../../src/views/ops-charges.ts";
import { parseRequestFilter, planRequestsView, REQUEST_ERRORS } from "../../src/views/ops-plan-requests.ts";
import { AI_RATE_SOURCE_WORDS, costingRates, KIND_OF_KEY, toCostingRate } from "../../src/ops/unit-cost-rates.ts";
import { formatRupeesPaise, monthEstimate, UNIT_COST_KINDS } from "../../src/ops/costing.ts";
import { LIMIT_KEYS } from "../../src/platform/limits/index.ts";
import { UNIT_COST_KEYS } from "../../src/ops/pg-store.ts";

const AT = new Date("2026-12-03T10:15:00Z");
const plan = (code: string, version: number, extra: Partial<OpsPlanVersion> = {}): OpsPlanVersion => ({
  id: `${code}-${version}`,
  code,
  version,
  name: code[0]?.toUpperCase() + code.slice(1),
  description: "",
  priceMonthlyInr: null,
  priceYearlyInr: null,
  features: [],
  displayOrder: 0,
  state: "published",
  createdAt: AT,
  limits: {},
  ...extra,
});

const PLANS: OpsPlanVersion[] = [
  plan("demo", 1, { displayOrder: 0, limits: { captures_month: { value: 100000, mode: "soft" } } }),
  plan("starter", 2, { displayOrder: 1, state: "draft", priceMonthlyInr: 1299, features: ["Expo Mode", "Kiro Lab"], limits: { members: { value: 3, mode: "hard" } } }),
  plan("starter", 1, { displayOrder: 1, priceMonthlyInr: 999, priceYearlyInr: 9990, limits: { members: { value: 2, mode: "hard" } } }),
  plan("growth", 1, { displayOrder: 2, state: "retired" }),
];

test("Plans and pricing: one group per code in display order, versions newest first, with prices, limits and what each allows", () => {
  const v = plansView(PLANS, [{ planCode: "starter", planVersion: 1 }, { planCode: "starter", planVersion: 1 }, { planCode: null, planVersion: null }], {});
  assert.deepEqual(v.groups.map((g) => [g.code, g.first, g.last, g.versions.map((x) => x.version)]), [
    ["demo", true, false, [1]],
    ["starter", false, false, [2, 1]],
    ["growth", false, true, [1]],
  ]);
  const [draft, published] = v.groups[1]?.versions ?? [];
  assert.equal(draft?.title, "Starter, version 2");
  assert.deepEqual([draft?.canEdit, draft?.canPublish, draft?.canNewVersion, draft?.canRetire], [true, true, false, true]);
  // The code has a draft already, so the published version offers no new draft version.
  assert.deepEqual([published?.canEdit, published?.canPublish, published?.canNewVersion, published?.canRetire], [false, false, false, true]);
  assert.equal(published?.monthly, "₹999 a month, excluding GST");
  assert.equal(published?.yearly, "₹9,990 a year, excluding GST");
  assert.equal(draft?.yearly, "No price");
  assert.equal(published?.inUse, "2 workspaces on this version.");
  assert.equal(draft?.inUse, "No workspace is on this version.");
  assert.deepEqual(published?.limits, [{ key: "members", label: "Team members", value: "2 members", mode: "Stops at the limit" }]);
  assert.equal(published?.limitsNote, "A key not listed is not limited.");
  assert.deepEqual(draft?.form, { name: "Starter", description: "", monthly: "1299", yearly: "", features: "Expo Mode\nKiro Lab" });
  const retired = v.groups[2]?.versions[0];
  assert.deepEqual([retired?.canEdit, retired?.canPublish, retired?.canNewVersion, retired?.canRetire], [false, false, false, false]);
  assert.match(retired?.limitsNote ?? "", /^No limit is set yet/);
  assert.equal(v.sentence, "3 plans, of which 2 have a published version. Prices are whole rupees excluding GST.");
  // A published version with no draft for its code offers "Edit as a new draft version".
  const alone = plansView([plan("starter", 1)], [], {});
  assert.equal(alone.groups[0]?.versions[0]?.canNewVersion, true);
});

test("Plans and pricing: fixed words for the codes, nothing for an unknown one; display order helpers", () => {
  assert.equal(plansView([], [], { notice: "plan_created" }).notice, PLAN_NOTICES.plan_created);
  assert.equal(plansView([], [], { error: "draft_exists" }).error, PLAN_ERRORS.draft_exists);
  assert.deepEqual([plansView([], [], { notice: "x", error: "constructor" }).notice, plansView([], [], { error: "constructor" }).error], [null, null]);
  assert.equal(plansView([], [], {}).empty, "There are no plans yet. Create the first one below.");
  assert.deepEqual(codesInOrder(PLANS), ["demo", "starter", "growth"]);
  assert.deepEqual(movedOrder(["a", "b", "c"], "c", "up"), ["a", "c", "b"]);
  assert.deepEqual(movedOrder(["a", "b", "c"], "a", "down"), ["b", "a", "c"]);
  assert.equal(movedOrder(["a", "b"], "a", "up"), null);
  assert.equal(movedOrder(["a", "b"], "b", "down"), null);
  assert.equal(movedOrder(["a"], "z", "down"), null);
});

test("Limits: a matrix of the draft and published versions by the 11 keys; one edit form per draft with the suggested modes", () => {
  const v = limitsView(PLANS, {});
  assert.deepEqual(v.columns.map((c) => [c.title, c.stateLabel]), [
    ["Demo, version 1", "Published"],
    ["Starter, version 2", "Draft"],
    ["Starter, version 1", "Published"],
  ]);
  assert.equal(v.retiredNote, "1 retired version is not shown.");
  assert.deepEqual(v.rows.map((r) => r.key), [...LIMIT_KEYS]);
  const members = v.rows.find((r) => r.key === "members");
  assert.deepEqual(members?.cells, [{ value: "Not limited", mode: null }, { value: "3 members", mode: "Hard" }, { value: "2 members", mode: "Hard" }]);
  assert.match(members?.counted ?? "", /never resets/);
  assert.equal(v.rows.find((r) => r.key === "captures_month")?.cells[0]?.mode, "Soft");
  assert.equal(v.drafts.length, 1);
  const fields = v.drafts[0]?.fields ?? [];
  assert.equal(fields.length, 11);
  assert.deepEqual(fields.find((f) => f.key === "members"), {
    key: "members",
    label: "Team members",
    counted: "What the workspace holds now; never resets by itself",
    valueName: "limit_members_value",
    modeName: "limit_members_mode",
    value: "3",
    mode: "hard",
    now: "Now 3 members, hard.",
  });
  // A key with no value gets OD-Z = A's suggested mode: captures and storage soft.
  assert.deepEqual([fields.find((f) => f.key === "captures_month")?.mode, fields.find((f) => f.key === "storage_mb")?.mode, fields.find((f) => f.key === "imports_month")?.mode], ["soft", "soft", "hard"]);
  assert.equal(fields.find((f) => f.key === "storage_mb")?.now, "Now not limited.");
  assert.deepEqual(Object.keys(SUGGESTED_MODE).sort(), [...LIMIT_KEYS].sort());
  assert.equal(v.noDrafts, null);
  assert.match(limitsView([plan("starter", 1)], {}).noDrafts ?? "", /^No plan has a draft version/);
  assert.equal(limitsView([], {}).empty, "There is no draft or published plan version to show.");
});

const uc = (key: OpsUnitCost["key"], model: string | null, valueInr: number, effectiveFrom: string, sharing: OpsUnitCost["sharing"] = null): OpsUnitCost => ({
  id: `${key}-${model ?? "none"}-${effectiveFrom}`,
  key,
  model,
  valueInr,
  effectiveFrom,
  sharing,
  createdAt: AT,
});
const CONFIG = { inputPer1kInr: 0.5, outputPer1kInr: 1 };

test("the unit_costs keys map one to one onto the costing kinds, with the model and the sharing rule", () => {
  assert.deepEqual(Object.keys(KIND_OF_KEY).sort(), [...UNIT_COST_KEYS].sort());
  assert.deepEqual(Object.values(KIND_OF_KEY).sort(), [...UNIT_COST_KINDS].sort());
  assert.deepEqual(toCostingRate(uc("ai_output_per_1k_tokens", "m1", 0.025, "2026-12-01")), { kind: "ai_output_per_1k", model: "m1", valueInr: 0.025, effectiveFrom: "2026-12-01" });
  assert.deepEqual(toCostingRate(uc("fixed_monthly", null, 15000, "2026-12-01", "usage")), { kind: "stack_fixed_month", model: null, valueInr: 15000, effectiveFrom: "2026-12-01", shareRule: "usage" });
  assert.deepEqual(toCostingRate(uc("storage_per_gb_month", null, 2, "2026-12-01")), { kind: "storage_per_gb_month", model: null, valueInr: 2, effectiveFrom: "2026-12-01" });
});

test("AI rates come from the table once it has one; until then from the config; the source is said in words", () => {
  const none = costingRates([], { inputPer1kInr: 0, outputPer1kInr: 0 });
  assert.deepEqual(none, { rates: [], aiSource: "none" });
  const config = costingRates([uc("storage_per_gb_month", null, 2, "2026-12-01")], CONFIG);
  assert.equal(config.aiSource, "config");
  assert.deepEqual(config.rates.map((r) => r.kind), ["storage_per_gb_month", "ai_input_per_1k", "ai_output_per_1k"]);
  const table = costingRates([uc("ai_input_per_1k_tokens", "m1", 1, "2026-12-01")], CONFIG);
  assert.equal(table.aiSource, "unit_costs");
  assert.deepEqual(table.rates.map((r) => [r.kind, r.model]), [["ai_input_per_1k", "m1"]]);
  for (const words of Object.values(AI_RATE_SOURCE_WORDS)) assert.ok(words.endsWith(".") && !words.includes("!"));
  // The mapped rates drive costing.ts: 2,000 input tokens of m1 at ₹1 per 1,000.
  const e = monthEstimate({
    month: "2026-12",
    workspaces: [{ id: "w", name: "W", demo: false, plan: null }],
    aiUsage: [{ workspaceId: "w", day: "2026-12-02", model: "m1", inputTokens: 2000, outputTokens: 0 }],
    storage: [],
    rates: table.rates,
    charges: [],
  });
  assert.equal(e.workspaces[0]?.cost.paise, 200);
});

test("Unit costs: one list per key and model, newest first, which rate is in force this month, and the AI rate source", () => {
  const rows = [
    uc("ai_input_per_1k_tokens", "m1", 0.025, "2026-11-01"),
    uc("ai_input_per_1k_tokens", "m1", 0.03, "2026-12-10"),
    uc("ai_input_per_1k_tokens", "m1", 0.04, "2027-01-01"),
    uc("fixed_monthly", null, 15000, "2026-10-01", "even"),
  ];
  const v = unitCostsView(rows, CONFIG, "2026-12", { notice: "unit_cost_added" });
  assert.deepEqual(v.groups.map((g) => [g.label, g.model, g.rows.map((r) => [r.effectiveFrom, r.value, r.status])]), [
    [
      "AI cost per 1,000 input tokens",
      "m1",
      [
        ["2027-01-01", "₹0.04", "later"],
        ["2026-12-10", "₹0.03", "in_force"],
        ["2026-11-01", "₹0.025", "replaced"],
      ],
    ],
    ["Fixed monthly cost of the stack", null, [["2026-10-01", "₹15,000", "in_force"]]],
  ]);
  assert.equal(v.groups[1]?.rows[0]?.sharing, "Shared evenly among the active workspaces");
  assert.equal(v.aiSource, AI_RATE_SOURCE_WORDS.unit_costs);
  assert.equal(v.defaultDay, "2026-12-01");
  assert.equal(v.month, "December 2026");
  assert.equal(v.notice, UNIT_COST_NOTICES.unit_cost_added);
  assert.equal(unitCostsView([], CONFIG, "2026-12", {}).aiSource, AI_RATE_SOURCE_WORDS.config);
  assert.match(unitCostsView([], CONFIG, "2026-12", {}).empty ?? "", /^No unit cost is entered yet/);
});

const charge = (code: string, extra: Partial<OpsServiceCharge> = {}): OpsServiceCharge => ({
  id: `id-${code}`,
  code,
  name: code,
  description: "",
  kind: "one_time",
  priceInr: null,
  state: "draft",
  createdAt: AT,
  ...extra,
});

test("Service charges: kind, price excluding GST and state, and which actions each state offers", () => {
  const v = chargesView(
    [charge("booth_kit", { kind: "per_event" }), charge("onboarding", { priceInr: 15000 }), charge("support", { kind: "monthly", priceInr: 2000, state: "published" }), charge("old", { state: "retired", priceInr: 10 })],
    {},
  );
  assert.deepEqual(v.charges.map((c) => [c.code, c.kindLabel, c.price, c.stateLabel, c.canEdit, c.canPublish, c.canRetire]), [
    ["booth_kit", "Per event", "No price yet", "Draft", true, false, true],
    ["onboarding", "One-time", "₹15,000, excluding GST", "Draft", true, true, true],
    ["support", "Monthly", "₹2,000, excluding GST", "Published", true, false, true],
    ["old", "One-time", "₹10, excluding GST", "Retired", false, false, false],
  ]);
  assert.equal(v.charges[1]?.form.price, "15000");
  assert.equal(v.sentence, "4 service charges, of which 1 is published. Prices are whole rupees excluding GST.");
});

const request = (id: string, extra: Partial<OpsPlanRequest> = {}): OpsPlanRequest => ({
  id,
  workspaceId: "w",
  workspaceName: "Sharma Supplies",
  requestedPlanCode: "starter",
  message: null,
  status: "open",
  operatorNote: null,
  createdAt: AT,
  closedAt: null,
  ...extra,
});

test("Plan requests: the filter, the rows with the plan's name, and the closed request's note", () => {
  assert.deepEqual(parseRequestFilter(undefined), { filter: "open", refused: false });
  assert.deepEqual(parseRequestFilter("all"), { filter: "all", refused: false });
  assert.deepEqual(parseRequestFilter("<script>"), { filter: "open", refused: true });
  const v = planRequestsView(
    [request("r1", { message: "We are three now." }), request("r2", { requestedPlanCode: "gone", status: "done", operatorNote: "Done.", closedAt: AT })],
    PLANS,
    "all",
    {},
  );
  assert.deepEqual(v.requests.map((r) => [r.workspace, r.plan, r.statusLabel, r.open, r.note, r.closed]), [
    ["Sharma Supplies", "Starter (starter)", "Open", true, null, null],
    ["Sharma Supplies", "gone", "Done", false, "Done.", "3 Dec 2026, 10:15 UTC"],
  ]);
  assert.equal(v.sentence, "2 requests in this list, newest first.");
  assert.equal(planRequestsView([], [], "declined", {}).empty, "There are no declined requests.");
  assert.equal(planRequestsView([], [], "open", { refused: true }).error, REQUEST_ERRORS.bad_filter);
});

test("formatRupeesPaise shows paise only when there are any, with Indian grouping and a sign", () => {
  assert.equal(formatRupeesPaise(0), "₹0");
  assert.equal(formatRupeesPaise(42), "₹0.42");
  assert.equal(formatRupeesPaise(5), "₹0.05");
  assert.equal(formatRupeesPaise(12_345_600), "₹1,23,456");
  assert.equal(formatRupeesPaise(-1250), "-₹12.50");
  assert.equal(formatRupeesPaise({ paise: 99_999_999, estimate: true }), "₹9,99,999.99");
  assert.throws(() => formatRupeesPaise(1.5), RangeError);
});
