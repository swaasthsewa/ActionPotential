// CR-01 tasks 59.2, 62.1, 64.1 and 65.1 (CR1-R54.6, CR1-R55.4, CR1-R57.3, CR1-R58.3, CR1-P9): the Workspaces tab view-model.
// One row per workspace with the plan version ("Not assigned" without one), members and this month's usage (against the plan's
// limit where it sets one), storage, and the month's cost, plan price, revenue and margin from src/ops/costing.ts, each an
// estimate; the per-plan rollup (planRollup); the "Assign plan" and "Add service charge" choices (published only, none on a
// demo copy); the name search; demo copies after the others; 50 a page; fixed words for every notice and error code. The rows
// carry workspace-level fields only.
// CR2-R16.1 (W1-J1): a version's yearly price shows next to the monthly one in the Price cell and the Assign plan choices, the
// revenue counts the monthly price only, and a yearly-only plan's note says why it brings no plan revenue this month.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_PLAN,
  NOT_ASSIGNED,
  NOT_PRICED,
  parseWorkspaceSearch,
  parseWorkspacesPage,
  SEARCH_MAX,
  USAGE_COLUMNS,
  USAGE_KEYS_SHOWN,
  WORKSPACE_ERRORS,
  WORKSPACE_NOTICES,
  workspacesHref,
  workspacesView,
  WORKSPACES_PAGE_SIZE,
  type WorkspacesInput,
} from "../../src/views/ops-workspaces.ts";
import { OPS_USAGE_KEYS, type OpsPlanVersion, type OpsServiceCharge, type OpsUnitCost, type OpsWorkspaceSummary } from "../../src/ops/pg-store.ts";
import { AI_RATE_SOURCE_WORDS, costingRates } from "../../src/ops/unit-cost-rates.ts";
import { ESTIMATE_LABEL } from "../../src/ops/costing.ts";

const AT = new Date("2026-11-01T00:00:00Z");
const ws = (id: string, name: string, extra: Partial<OpsWorkspaceSummary> = {}): OpsWorkspaceSummary => ({
  id,
  name,
  planCode: null,
  planVersion: null,
  priceMonthlyInr: null,
  memberCount: 2,
  createdAt: AT,
  sandbox: false,
  demo: false,
  ...extra,
});
const plan = (code: string, version: number, extra: Partial<OpsPlanVersion> = {}): OpsPlanVersion => ({
  id: `plan-${code}-${version}`,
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
const charge = (code: string, extra: Partial<OpsServiceCharge> = {}): OpsServiceCharge => ({
  id: `id-${code}`,
  code,
  name: code[0]?.toUpperCase() + code.slice(1),
  description: "",
  kind: "one_time",
  priceInr: 5000,
  state: "published",
  createdAt: AT,
  ...extra,
});
const fixed = (valueInr: number, effectiveFrom: string): OpsUnitCost => ({ id: "f", key: "fixed_monthly", model: null, valueInr, effectiveFrom, sharing: "even", createdAt: AT });
const CONFIG = { inputPer1kInr: 0.5, outputPer1kInr: 1 };

const GROWTH = plan("growth", 1, { priceMonthlyInr: 999, displayOrder: 1, limits: { captures_month: { value: 500, mode: "soft" }, members: { value: 10, mode: "hard" } } });
const PLANS = [plan("starter", 1, { displayOrder: 0 }), GROWTH, plan("growth", 2, { displayOrder: 1, state: "draft" })];

function input(extra: Partial<WorkspacesInput> = {}): WorkspacesInput {
  return {
    summary: [
      ws("b", "Zed traders", { memberCount: 4 }),
      ws("d", "Sharma Educational Supplies", { demo: true, sandbox: true }),
      ws("a", "Asha exports", { planCode: "growth", planVersion: 1, priceMonthlyInr: 999 }),
    ],
    usage: [
      { workspaceId: "b", key: "events", value: 3 },
      { workspaceId: "b", key: "captures_month", value: 1200 },
      { workspaceId: "b", key: "ai_tokens_month", value: 150_000 },
      { workspaceId: "a", key: "captures_month", value: 400 },
    ],
    storage: [
      { workspaceId: "b", bytes: 2048 },
      { workspaceId: "d", bytes: 5 * 1024 * 1024 },
    ],
    ai: [
      { workspaceId: "b", day: "2026-12-01", purpose: "chat_extract", model: "anthropic.claude", inputTokens: 2000, outputTokens: 1000, calls: 2 },
      { workspaceId: "d", day: "2026-12-01", purpose: "card_read", model: "simulator", inputTokens: 9999, outputTokens: 9999, calls: 9 },
    ],
    rates: costingRates([fixed(300, "2026-12-01")], CONFIG),
    charges: [{ id: "c1", workspaceId: "a", code: "onboarding", name: "Onboarding", kind: "one_time", quantity: 1, unitPriceInr: 5000, totalInr: 5000, addedAt: new Date("2026-12-02T09:00:00Z") }],
    plans: PLANS,
    catalogue: [charge("onboarding"), charge("booth_kit", { state: "draft", priceInr: null })],
    month: "2026-12",
    page: 1,
    search: { q: null, refused: false },
    ...extra,
  };
}

test("every ops_usage key except members has a column; members has its own", () => {
  assert.deepEqual([...USAGE_KEYS_SHOWN].sort(), [...OPS_USAGE_KEYS].sort());
  assert.ok(!USAGE_COLUMNS.some((c) => (c.key as string) === "members"));
});

test("one row per workspace: plan, usage against its limits, storage, and cost, price, revenue and margin from costing.ts", () => {
  const v = workspacesView(input());
  assert.equal(v.label, ESTIMATE_LABEL);
  assert.deepEqual(
    v.rows.map((r) => [r.name, r.tag, r.plan, r.planCode, r.members, r.storage, r.aiCost, r.cost, r.price, r.revenue, r.margin]),
    [
      // ₹300 a month of stack cost shared evenly by the two workspaces that are not demo copies; Asha's revenue is ₹999 + ₹5,000.
      ["Asha exports", null, "Growth, version 1", "growth v1", "2 of 10", "0 bytes", "₹0", "₹150", "₹999 a month", "₹5,999", "₹5,849 (97.5%)"],
      // 2,000 input tokens at ₹0.50 and 1,000 output at ₹1 per 1,000 (the config rates): ₹2, plus the stack share.
      ["Zed traders", null, NOT_ASSIGNED, null, "4", "2 KB", "₹2", "₹152", NOT_PRICED, "₹0", "-₹152"],
      // The Simulators cost nothing; a demo copy carries no stack share and brings no revenue.
      ["Sharma Educational Supplies", "Demo copy", NOT_ASSIGNED, null, "2", "5 MB", "₹0", "₹0", NOT_PRICED, "₹0", "₹0"],
    ],
  );
  assert.deepEqual(v.rows[0]?.usage, { events: "0", mcp_keys: "0", captures_month: "400 of 500", imports_month: "0", ai_calls_month: "0", ai_tokens_month: "0" });
  assert.deepEqual(v.rows[1]?.usage, { events: "3", mcp_keys: "0", captures_month: "1,200", imports_month: "0", ai_calls_month: "0", ai_tokens_month: "1,50,000" });
  assert.deepEqual(v.rows[0]?.charges, ["Onboarding × 1: ₹5,000"]);
  assert.deepEqual(
    v.rows.map((r) => r.revenueNote),
    [null, "No plan is assigned, so only service charges count.", "Demo copies bring no revenue."],
  );
  assert.equal(v.sentence, "3 workspaces, of which 1 is a demo copy. Usage and estimates count December 2026 in UTC.");
  assert.deepEqual([v.prevHref, v.nextHref, v.empty], [null, null, null]);
});

test("the per-plan rollup, the totals and the cost notes, each an estimate, with the rate source and the missing rates", () => {
  const v = workspacesView(input());
  assert.deepEqual(
    v.rollup.map((r) => [r.label, r.workspaces, r.planRevenue, r.chargeRevenue, r.revenue, r.cost, r.margin]),
    [
      ["Growth", "1", "₹999", "₹5,000", "₹5,999", "₹150", "₹5,849 (97.5%)"],
      [NO_PLAN, "1", "₹0", "₹0", "₹0", "₹152", "-₹152"],
      ["Demo copies", "1", "₹0", "₹0", "₹0", "₹0", "₹0"],
    ],
  );
  assert.deepEqual(v.totals, { cost: "₹302", revenue: "₹5,999", margin: "₹5,697 (95%)" });
  assert.match(v.costNotes[0] ?? "", /^Every cost, revenue and margin figure is an estimate/);
  assert.ok(v.costNotes.includes(AI_RATE_SOURCE_WORDS.config));
  // The demo copy stores 5 MB and no storage rate is entered.
  assert.ok(v.costNotes.some((n) => n.startsWith("Storage per GB-month: no rate is in force")));
});

test("a new rate changes the estimate: the stack share follows the fixed cost in force for the month", () => {
  const before = workspacesView(input({ rates: costingRates([], CONFIG) }));
  const after = workspacesView(input({ rates: costingRates([fixed(300, "2026-12-01"), fixed(900, "2026-12-15")], CONFIG) }));
  assert.equal(before.rows[0]?.cost, "₹0");
  // The rate in force on the month's last day counts for the whole month: ₹900 shared by two.
  assert.equal(after.rows[0]?.cost, "₹450");
  // A rate from next month does not count yet.
  assert.equal(workspacesView(input({ rates: costingRates([fixed(900, "2027-01-01")], CONFIG) })).rows[0]?.cost, "₹0");
});

test("Assign plan offers published versions other than the one in use, Add service charge the published charges; none on a demo copy", () => {
  const v = workspacesView(input());
  const [asha, zed, demo] = v.rows;
  assert.deepEqual(asha?.assignChoices?.map((c) => c.label), ["Starter, version 1 (no price)"]);
  assert.deepEqual(zed?.assignChoices?.map((c) => c.label), ["Starter, version 1 (no price)", "Growth, version 1 (₹999 a month)"]);
  assert.equal(zed?.assignChoices?.[1]?.value, GROWTH.id);
  assert.deepEqual(zed?.chargeChoices, [{ value: "onboarding", label: "Onboarding (one-time, ₹5,000 excluding GST)" }]);
  assert.equal(demo?.assignChoices, null);
  assert.equal(demo?.chargeChoices, null);
  assert.deepEqual([v.noPlanToAssign, v.noChargeToAdd], [null, null]);
  const bare = workspacesView(input({ plans: [plan("starter", 1, { state: "draft" })], catalogue: [] }));
  assert.match(bare.noPlanToAssign ?? "", /^No plan version is published yet/);
  assert.match(bare.noChargeToAdd ?? "", /^No service charge is published yet/);
});

test("the name search narrows the rows but not the figures; a refused search shows every workspace with its fixed words", () => {
  const v = workspacesView(input({ search: { q: "ZED", refused: false } }));
  assert.deepEqual(v.rows.map((r) => r.name), ["Zed traders"]);
  // The stack is still shared by both workspaces that are not demo copies.
  assert.equal(v.rows[0]?.cost, "₹152");
  assert.equal(v.rollup.length, 3);
  assert.match(v.sentence, /1 workspace matches the search\.$/);
  assert.equal(workspacesView(input({ search: { q: "nobody", refused: false } })).empty, "No workspace name contains that text.");
  const refused = workspacesView(input({ search: parseWorkspaceSearch("x".repeat(SEARCH_MAX + 1)) }));
  assert.equal(refused.rows.length, 3);
  assert.equal(refused.error, WORKSPACE_ERRORS.bad_search);
  assert.ok(!JSON.stringify(refused).includes("x".repeat(SEARCH_MAX + 1)), "the refused text is not shown");
});

test("parseWorkspaceSearch: trimmed, 1 to 60 characters, no control characters", () => {
  assert.deepEqual(parseWorkspaceSearch(undefined), { q: null, refused: false });
  assert.deepEqual(parseWorkspaceSearch("  "), { q: null, refused: false });
  assert.deepEqual(parseWorkspaceSearch("  Asha "), { q: "Asha", refused: false });
  assert.deepEqual(parseWorkspaceSearch("a\u0000b"), { q: null, refused: true });
  assert.deepEqual(parseWorkspaceSearch("y".repeat(SEARCH_MAX)), { q: "y".repeat(SEARCH_MAX), refused: false });
});

test("notices and errors are fixed words for fixed codes; an unknown code shows nothing", () => {
  assert.equal(workspacesView(input({ query: { notice: "plan_assigned" } })).notice, WORKSPACE_NOTICES.plan_assigned);
  assert.equal(workspacesView(input({ query: { error: "same_plan" } })).error, WORKSPACE_ERRORS.same_plan);
  const odd = workspacesView(input({ query: { notice: "<b>hi</b>", error: "toString" } }));
  assert.deepEqual([odd.notice, odd.error], [null, null]);
  for (const t of [...Object.values(WORKSPACE_NOTICES), ...Object.values(WORKSPACE_ERRORS)]) assert.ok(!t.includes("!") && t.endsWith("."), t);
});

test("no workspaces is said in words", () => {
  const v = workspacesView(input({ summary: [], usage: [], storage: [], ai: [], charges: [] }));
  assert.equal(v.empty, "There are no workspaces yet.");
  assert.deepEqual(v.rows, []);
});

test("50 rows a page, with previous and next links that keep the search; a page past the end shows the last", () => {
  const summary = Array.from({ length: WORKSPACES_PAGE_SIZE + 7 }, (_, i) => ws(`id-${String(i).padStart(3, "0")}`, `Workspace ${String(i).padStart(3, "0")}`));
  const base = input({ summary, usage: [], storage: [], ai: [], charges: [] });
  const first = workspacesView({ ...base, page: 1 });
  assert.equal(first.rows.length, WORKSPACES_PAGE_SIZE);
  assert.deepEqual([first.prevHref, first.nextHref], [null, "/ops/workspaces?page=2"]);
  const second = workspacesView({ ...base, page: 2 });
  assert.equal(second.rows.length, 7);
  assert.deepEqual([second.prevHref, second.nextHref], ["/ops/workspaces", null]);
  assert.match(second.sentence, /Page 2 of 2\.$/);
  assert.equal(workspacesView({ ...base, page: 99 }).page, 2);
  const searched = workspacesView({ ...base, search: { q: "Work space", refused: false } });
  assert.equal(searched.rows.length, 0);
  assert.equal(workspacesHref({ q: "Asha & co", page: 2 }), "/ops/workspaces?q=Asha+%26+co&page=2");
  assert.equal(workspacesHref({ q: "Asha", notice: "charge_added" }), "/ops/workspaces?q=Asha&notice=charge_added");
});

test("parseWorkspacesPage accepts whole numbers from 1 to 10,000 only", () => {
  assert.equal(parseWorkspacesPage("3"), 3);
  for (const bad of [undefined, "", "0", "-1", "1.5", "abc", "100001", "1e3"]) assert.equal(parseWorkspacesPage(bad), 1, String(bad));
});

test("CR2-R16.1: the Price cell and the Assign choices show the yearly price where the version has one; revenue counts the monthly price", () => {
  const yearlyGrowth = plan("growth", 1, { priceMonthlyInr: 999, priceYearlyInr: 9_990, displayOrder: 1 });
  const annual = plan("annual", 1, { priceMonthlyInr: null, priceYearlyInr: 1_20_000, displayOrder: 2 });
  const v = workspacesView(
    input({
      plans: [plan("starter", 1, { displayOrder: 0 }), yearlyGrowth, annual],
      summary: [ws("a", "Asha exports", { planCode: "growth", planVersion: 1, priceMonthlyInr: 999 }), ws("y", "Yearly traders", { planCode: "annual", planVersion: 1, priceMonthlyInr: null })],
      charges: [],
    }),
  );
  const [asha, yearly] = v.rows;
  assert.deepEqual([asha?.price, asha?.revenue, asha?.revenueNote], ["₹999 a month or ₹9,990 a year", "₹999", null]);
  assert.deepEqual([yearly?.price, yearly?.revenue], ["₹1,20,000 a year", "₹0"]);
  assert.match(yearly?.revenueNote ?? "", /^The plan has only a yearly price\. No billing period is recorded/);
  assert.deepEqual(yearly?.assignChoices?.map((c) => c.label), ["Starter, version 1 (no price)", "Growth, version 1 (₹999 a month or ₹9,990 a year)"]);
  assert.match(v.costNotes[0] ?? "", /a yearly price is shown but not counted in a month\.$/);
  assert.ok(!JSON.stringify(v).includes("Rs "));
});
