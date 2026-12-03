// CR-01 task 64.1 (CR1-R57.1, CR1-R57.2, CR1-R57.3, CR1-R59.1; also CR1-R54.6, CR1-R55.1, CR1-R58.1): the pure costing
// maths of src/ops/costing.ts. Unit costs chosen by effective date (per day for AI, the month's last day for storage and the
// stack), missing rates read as 0 and reported, AI cost per workspace and model rounded once per workspace, storage per
// GB-month (2^30 bytes), the stack shared evenly or by usage with exact remainders, revenue from the plan price and each
// service charge kind, demo copies with no revenue, the plan rollup, the owner's statement estimate and the rupee formatter.
// Every expected figure is exact paise worked out by hand from fixed rates.
// CR2-R16.1 (W1-J1): no billing period is recorded, so a month counts the monthly price; the yearly price is carried for the
// pages, never added; a yearly-only plan says so (revenueNote yearly_only) rather than reading as not priced.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aiCost,
  aiCostBy,
  apportion,
  BYTES_PER_GB,
  chargesForMonth,
  DEMO_GROUP,
  ESTIMATE_LABEL,
  formatRate,
  formatRupees,
  marginPercent,
  missingRateWords,
  monthEnd,
  monthEstimate,
  NO_PLAN_GROUP,
  planRollup,
  rateE4,
  rateForMonth,
  rateOn,
  ratesFromConfig,
  stackFixedPaise,
  stackShare,
  statementEstimate,
  STATEMENT_GST_NOTE,
  STATEMENT_LABEL,
  storageCost,
  workspaceEstimate,
  type AiUsageInput,
  type CostingWorkspace,
  type Money,
  type UnitCostRate,
  type WorkspaceChargeInput,
} from "../../src/ops/costing.ts";
import type { OpsAiUsageRow, OpsStorageRow } from "../../src/ops/pg-store.ts";

const p = (paise: number): Money => ({ paise, estimate: true });
const paiseOf = (m: Money | null | undefined): number | null => (m ? m.paise : null);

// Fixed rates. AI: every model ₹0.0100 in / ₹0.0300 out per 1,000 tokens; "m-pro" ₹0.2500 in / ₹1.0000 out, with its input
// rate raised to ₹0.5000 from 16 March 2026. Storage ₹2 per GB-month, ₹3 from 15 March. Stack ₹10,000 a month, by usage.
const RATES: UnitCostRate[] = [
  { kind: "ai_input_per_1k", model: null, valueInr: "0.0100", effectiveFrom: "2026-01-01" },
  { kind: "ai_output_per_1k", model: null, valueInr: "0.0300", effectiveFrom: "2026-01-01" },
  { kind: "ai_input_per_1k", model: "m-pro", valueInr: "0.2500", effectiveFrom: "2026-01-01" },
  { kind: "ai_output_per_1k", model: "m-pro", valueInr: "1.0000", effectiveFrom: "2026-01-01" },
  { kind: "ai_input_per_1k", model: "m-pro", valueInr: "0.5000", effectiveFrom: "2026-03-16" },
  { kind: "storage_per_gb_month", model: null, valueInr: "2.0000", effectiveFrom: "2026-01-01" },
  { kind: "storage_per_gb_month", model: null, valueInr: "3.0000", effectiveFrom: "2026-03-15" },
  { kind: "stack_fixed_month", model: null, valueInr: "10000.0000", effectiveFrom: "2026-01-01", shareRule: "usage" },
];

const row = (workspaceId: string, day: string, model: string, inputTokens: number, outputTokens: number): AiUsageInput => ({ workspaceId, day, model, inputTokens, outputTokens });

test("a unit cost reads as whole ten-thousandths of a rupee, from numeric text or a number", () => {
  assert.equal(rateE4("0.0250"), 250);
  assert.equal(rateE4("12"), 120_000);
  assert.equal(rateE4("9999999999.9999"), 99_999_999_999_999);
  assert.equal(rateE4(0.25), 2_500);
  assert.equal(rateE4(0.0025), 25);
  assert.throws(() => rateE4("1.23456"), RangeError);
  assert.throws(() => rateE4("-1"), RangeError);
  assert.throws(() => rateE4(Number.NaN), RangeError);
  assert.throws(() => rateE4(-0.5), RangeError);
});

test("the rate in force is the latest effective date on or before the day; a month uses its last day", () => {
  assert.equal(rateOn(RATES, "storage_per_gb_month", "2026-03-14").valueE4, 20_000);
  const changed = rateOn(RATES, "storage_per_gb_month", "2026-03-15");
  assert.deepEqual(changed, { kind: "storage_per_gb_month", model: null, valueE4: 30_000, effectiveFrom: "2026-03-15", missing: false, shareRule: "even" });
  assert.equal(rateForMonth(RATES, "storage_per_gb_month", "2026-02").valueE4, 20_000);
  // A rate that starts during March counts for the whole of March.
  assert.equal(rateForMonth(RATES, "storage_per_gb_month", "2026-03").valueE4, 30_000);
  assert.equal(rateForMonth(RATES, "storage_per_gb_month", "2026-03").effectiveFrom, "2026-03-15");
  // Before the first rate: missing, read as 0.
  assert.deepEqual(rateForMonth(RATES, "storage_per_gb_month", "2025-12"), { kind: "storage_per_gb_month", model: null, valueE4: 0, effectiveFrom: null, missing: true, shareRule: "even" });
  // A model's own rate wins over the rate for every model; another model falls back to it.
  assert.equal(rateOn(RATES, "ai_input_per_1k", "2026-03-15", "m-pro").valueE4, 2_500);
  assert.equal(rateOn(RATES, "ai_input_per_1k", "2026-03-16", "m-pro").valueE4, 5_000);
  assert.equal(rateOn(RATES, "ai_input_per_1k", "2026-03-16", "m-lite").valueE4, 100);
  assert.equal(rateOn(RATES, "ai_input_per_1k", "2026-03-16", "m-lite").model, "m-lite");
  // The stack rate carries its sharing rule.
  const stack = rateForMonth(RATES, "stack_fixed_month", "2026-03");
  assert.equal(stack.shareRule, "usage");
  assert.equal(stackFixedPaise(stack), 1_000_000);
  // Two rates on the same day: the one listed last wins.
  const twice: UnitCostRate[] = [
    { kind: "stack_fixed_month", model: null, valueInr: "1", effectiveFrom: "2026-01-01" },
    { kind: "stack_fixed_month", model: null, valueInr: "2", effectiveFrom: "2026-01-01" },
  ];
  assert.equal(rateOn(twice, "stack_fixed_month", "2026-01-01").valueE4, 20_000);
});

test("months and days are checked", () => {
  assert.equal(monthEnd("2026-02"), "2026-02-28");
  assert.equal(monthEnd("2028-02"), "2028-02-29");
  assert.equal(monthEnd("2026-12"), "2026-12-31");
  assert.throws(() => monthEnd("2026-13"), RangeError);
  assert.throws(() => rateOn(RATES, "storage_per_gb_month", "2026-02-30"), RangeError);
  assert.throws(() => aiCost([], RATES, "March"), RangeError);
  assert.throws(() => rateOn([{ kind: "storage_per_gb_month", model: null, valueInr: "1", effectiveFrom: "1 March" }], "storage_per_gb_month", "2026-03-01"), RangeError);
});

test("AI cost per workspace and model uses the rate of each row's day and rounds once per workspace", () => {
  const rows: AiUsageInput[] = [
    // m-pro before the change: 1,000 × 2,500 + 500 × 10,000 = 7,500,000 (75 paise exactly).
    row("w1", "2026-03-10", "m-pro", 1_000, 500),
    // m-pro after the change: 1,000 × 5,000 = 5,000,000 (50 paise).
    row("w1", "2026-03-20", "m-pro", 1_000, 0),
    // m-lite at the rate for every model: 12,345 × 100 + 6,789 × 300 = 3,271,200 (32.712 paise).
    row("w1", "2026-03-20", "m-lite", 12_345, 6_789),
    // The Simulators cost nothing and need no rate.
    row("w1", "2026-03-21", "simulator", 50_000, 50_000),
    // Outside March: left out.
    row("w1", "2026-02-28", "m-pro", 1_000_000, 1_000_000),
    row("w1", "2026-04-01", "m-pro", 1_000_000, 1_000_000),
    // w2: 1,000 × 2,500 = 2,500,000 (25 paise).
    row("w2", "2026-03-01", "m-pro", 1_000, 0),
  ];
  const r = aiCost(rows, RATES, "2026-03");
  assert.equal(r.month, "2026-03");
  assert.deepEqual(r.missing, []);
  assert.deepEqual(
    r.workspaces.map((w) => [w.workspaceId, w.inputTokens, w.outputTokens, w.cost.paise]),
    [
      ["w1", 64_345, 57_289, 158],
      ["w2", 1_000, 0, 25],
    ],
  );
  // 15,771,200 / 100,000 = 157.712, so 158; the model lines (32.712 and 125) are apportioned to add up to it.
  const w1 = r.workspaces[0];
  assert.ok(w1);
  assert.deepEqual(
    w1.models.map((m) => [m.model, m.inputTokens, m.outputTokens, m.cost.paise]),
    [
      ["m-lite", 12_345, 6_789, 33],
      ["m-pro", 2_000, 500, 125],
      ["simulator", 50_000, 50_000, 0],
    ],
  );
  assert.equal(w1.models.reduce((s, m) => s + m.cost.paise, 0), w1.cost.paise);
  assert.equal(r.total.paise, 183);
  assert.equal(r.total.estimate, true);
});

test("AI rounding is half up on the workspace's exact sum, not per row", () => {
  // ₹0.0025 per 1,000 input tokens: 1,000 tokens cost 0.25 paise.
  const rates: UnitCostRate[] = [{ kind: "ai_input_per_1k", model: null, valueInr: "0.0025", effectiveFrom: "2026-01-01" }, { kind: "ai_output_per_1k", model: null, valueInr: "0", effectiveFrom: "2026-01-01" }];
  const cost = (n: number): number => aiCost(Array.from({ length: n }, (_, i) => row("w", `2026-03-${String(i + 1).padStart(2, "0")}`, "m", 1_000, 0)), rates, "2026-03").workspaces[0]?.cost.paise ?? -1;
  assert.equal(cost(1), 0); // 0.25
  assert.equal(cost(2), 1); // 0.5 rounds up
  assert.equal(cost(5), 1); // 1.25
  assert.equal(cost(6), 2); // 1.5 rounds up
  assert.equal(cost(7), 2); // 1.75; per-row rounding would give 0
  // Very large token counts stay exact (bigint products).
  const big = aiCost([row("w", "2026-03-01", "m", 9_000_000_000_000, 0)], rates, "2026-03");
  assert.equal(big.workspaces[0]?.cost.paise, 2_250_000_000);
});

test("negative or fractional token counts count as their whole non-negative part", () => {
  const r = aiCost([row("w", "2026-03-01", "m-pro", -500, 1_000.9)], RATES, "2026-03");
  assert.equal(r.workspaces[0]?.inputTokens, 0);
  assert.equal(r.workspaces[0]?.outputTokens, 1_000);
  assert.equal(r.workspaces[0]?.cost.paise, 100); // 1,000 × 10,000 / 100,000
});

test("a missing AI rate reads as 0 and is reported per kind and model", () => {
  const rates: UnitCostRate[] = [
    { kind: "ai_input_per_1k", model: "m-pro", valueInr: "0.2500", effectiveFrom: "2026-03-10" },
    { kind: "ai_output_per_1k", model: "m-pro", valueInr: "1.0000", effectiveFrom: "2026-03-10" },
  ];
  const r = aiCost(
    [
      row("w1", "2026-03-09", "m-pro", 1_000, 0), // before the rate: missing input only (no output tokens)
      row("w1", "2026-03-10", "m-pro", 1_000, 0), // 25 paise
      row("w1", "2026-03-11", "m-other", 1_000, 1_000), // no rate for this model at all
      row("w1", "2026-03-12", "simulator", 1_000, 1_000),
    ],
    rates,
    "2026-03",
  );
  assert.equal(r.workspaces[0]?.cost.paise, 25);
  assert.deepEqual(r.missing, [
    { kind: "ai_input_per_1k", model: "m-other" },
    { kind: "ai_input_per_1k", model: "m-pro" },
    { kind: "ai_output_per_1k", model: "m-other" },
  ]);
  assert.equal(missingRateWords({ kind: "ai_output_per_1k", model: "m-other" }), "AI cost per 1,000 output tokens for m-other: no rate is in force, so it counts as ₹0.");
  assert.equal(missingRateWords({ kind: "storage_per_gb_month", model: null }), "Storage per GB-month: no rate is in force, so it counts as ₹0.");
  // With no rates at all, every cost is 0.
  assert.equal(aiCost([row("w1", "2026-03-01", "m", 5_000, 5_000)], [], "2026-03").total.paise, 0);
});

test("aiCostBy groups any window of rows, each group rounded once, the total the sum of the groups", () => {
  const rows: OpsAiUsageRow[] = [
    { workspaceId: "w1", day: "2026-03-10", purpose: "extract", model: "m-pro", inputTokens: 1_000, outputTokens: 500, calls: 2 },
    { workspaceId: "w2", day: "2026-03-10", purpose: "draft", model: "m-lite", inputTokens: 12_345, outputTokens: 6_789, calls: 1 },
    { workspaceId: "w1", day: "2026-02-27", purpose: "extract", model: "m-pro", inputTokens: 2_000, outputTokens: 0, calls: 1 },
  ];
  const byDay = aiCostBy(rows, RATES, (r) => r.day);
  assert.deepEqual(
    [...byDay.groups.entries()].map(([k, g]) => [k, g.inputTokens, g.outputTokens, g.cost.paise]),
    [
      ["2026-03-10", 13_345, 7_289, 108], // 7,500,000 + 3,271,200 = 10,771,200 → 107.712
      ["2026-02-27", 2_000, 0, 50],
    ],
  );
  assert.equal(byDay.total.paise, 158);
  const byPurpose = aiCostBy(rows, RATES, (r) => `${r.purpose}/${r.model}`);
  assert.equal(byPurpose.groups.get("draft/m-lite")?.cost.paise, 33);
  assert.equal(byPurpose.groups.get("extract/m-pro")?.cost.paise, 125);
});

test("the config's AI rates become unit costs for every model, and a rate of 0 reads as missing", () => {
  const rates = ratesFromConfig({ inputPer1kInr: 0.5, outputPer1kInr: 0 });
  assert.deepEqual(rates, [{ kind: "ai_input_per_1k", model: null, valueInr: 0.5, effectiveFrom: "1970-01-01" }]);
  const r = aiCost([row("w", "2026-03-01", "any-model", 2_000, 10)], rates, "2026-03");
  assert.equal(r.total.paise, 100);
  assert.deepEqual(r.missing, [{ kind: "ai_output_per_1k", model: "any-model" }]);
});

test("storage costs bytes / 2^30 × the GB-month rate, rounded half up per workspace", () => {
  assert.equal(BYTES_PER_GB, 1_073_741_824);
  const rate = rateForMonth(RATES, "storage_per_gb_month", "2026-02"); // ₹2
  const rows: OpsStorageRow[] = [
    { workspaceId: "w2", bytes: BYTES_PER_GB }, // 1 GB: 200 paise
    { workspaceId: "w1", bytes: BYTES_PER_GB }, // 1.5 GB in two rows: 300 paise
    { workspaceId: "w1", bytes: BYTES_PER_GB / 2 },
    { workspaceId: "w3", bytes: 0 },
  ];
  const r = storageCost(rows, rate);
  assert.deepEqual(
    r.workspaces.map((w) => [w.workspaceId, w.bytes, w.cost.paise]),
    [
      ["w1", 1.5 * BYTES_PER_GB, 300],
      ["w2", BYTES_PER_GB, 200],
      ["w3", 0, 0],
    ],
  );
  assert.equal(r.total.paise, 500);
  assert.deepEqual(r.missing, []);
  // GB is 2^30 bytes: 10^9 bytes at ₹100 per GB-month are 9,313.2257 paise, not 10,000.
  const hundred = rateOn([{ kind: "storage_per_gb_month", model: null, valueInr: "100", effectiveFrom: "2026-01-01" }], "storage_per_gb_month", "2026-03-31");
  assert.equal(storageCost([{ workspaceId: "w", bytes: 1_000_000_000 }], hundred).total.paise, 9_313);
  // Half a paisa rounds up; just under it rounds down. ₹0.0001 per GB-month: 50 GB is 0.5 paise.
  const tiny = rateOn([{ kind: "storage_per_gb_month", model: null, valueInr: "0.0001", effectiveFrom: "2026-01-01" }], "storage_per_gb_month", "2026-03-31");
  assert.equal(storageCost([{ workspaceId: "w", bytes: 50 * BYTES_PER_GB }], tiny).total.paise, 1);
  assert.equal(storageCost([{ workspaceId: "w", bytes: 50 * BYTES_PER_GB - 1 }], tiny).total.paise, 0);
  // The wrong kind of rate is refused.
  assert.throws(() => storageCost(rows, rateForMonth(RATES, "stack_fixed_month", "2026-03")), RangeError);
});

test("a missing storage rate counts as 0 and is reported only when there are bytes", () => {
  const none = rateForMonth([], "storage_per_gb_month", "2026-03");
  const r = storageCost([{ workspaceId: "w", bytes: 5 * BYTES_PER_GB }], none);
  assert.equal(r.total.paise, 0);
  assert.deepEqual(r.missing, [{ kind: "storage_per_gb_month", model: null }]);
  assert.deepEqual(storageCost([{ workspaceId: "w", bytes: 0 }], none).missing, []);
});

test("apportion adds up exactly, gives the remainder to the largest remainders, ties to the earlier one", () => {
  assert.deepEqual(apportion(10n, [1n, 1n, 1n]), [4n, 3n, 3n]);
  assert.deepEqual(apportion(1000n, [100n, 200n, 0n]), [333n, 667n, 0n]);
  assert.deepEqual(apportion(5n, [0n, 0n]), [3n, 2n]);
  assert.deepEqual(apportion(0n, [3n, 4n]), [0n, 0n]);
  assert.deepEqual(apportion(7n, []), []);
  assert.throws(() => apportion(-1n, [1n]), RangeError);
});

test("the stack is shared evenly among workspaces that are not demo copies, the remainder paise in id order", () => {
  const ws = [
    { id: "c", demo: false },
    { id: "a", demo: false },
    { id: "d", demo: true },
    { id: "b", demo: false },
  ];
  const r = stackShare(1_000, "even", ws);
  assert.equal(r.applied, "even");
  assert.deepEqual(Object.fromEntries([...r.shares].map(([k, m]) => [k, m.paise])), { a: 334, b: 333, c: 333, d: 0 });
  assert.equal([...r.shares.values()].reduce((s, m) => s + m.paise, 0), 1_000);
  assert.equal(r.unshared.paise, 0);
  // 1,000,005 paise among 7: 142,857 each leaves 6, one each for the first 6.
  const seven = stackShare(1_000_005, "even", Array.from({ length: 7 }, (_, i) => ({ id: `w${i}`, demo: false })));
  assert.deepEqual([...seven.shares.values()].map((m) => m.paise), [142_858, 142_858, 142_858, 142_858, 142_858, 142_858, 142_857]);
});

test("by usage share, the stack follows AI plus storage cost, with exact remainders", () => {
  const ws = [
    { id: "a", demo: false },
    { id: "b", demo: false },
    { id: "c", demo: false },
    { id: "d", demo: true },
  ];
  const usage = new Map([
    ["a", 100],
    ["b", 200],
    ["c", 0],
    ["d", 5_000], // demo copies carry no share whatever their use
  ]);
  const r = stackShare(1_000, "usage", ws, usage);
  assert.equal(r.applied, "usage");
  // 333.33 and 666.67: the one paisa left goes to b, the larger remainder.
  assert.deepEqual(Object.fromEntries([...r.shares].map(([k, m]) => [k, m.paise])), { a: 333, b: 667, c: 0, d: 0 });
  // No usage at all: an even split.
  const flat = stackShare(1_000, "usage", ws, new Map());
  assert.equal(flat.applied, "even");
  assert.deepEqual([...flat.shares.values()].map((m) => m.paise), [334, 333, 333, 0]);
  // Only demo copies: nothing is shared and the whole cost is unshared.
  const none = stackShare(1_000, "even", [{ id: "d", demo: true }]);
  assert.equal(none.applied, "none");
  assert.equal(none.unshared.paise, 1_000);
  assert.equal(none.shares.get("d")?.paise, 0);
  assert.throws(() => stackShare(-1, "even", ws), RangeError);
  assert.throws(() => stackShare(1.5, "even", ws), RangeError);
});

const CHARGES: WorkspaceChargeInput[] = [
  { workspaceId: "w1", code: "onboarding", name: "Workspace onboarding and set-up", kind: "one_time", priceInr: 5_000, quantity: 1, addedOn: "2026-03-05" },
  { workspaceId: "w1", code: "team_training", name: "Team training session", kind: "one_time", priceInr: 4_000, quantity: 1, addedOn: "2026-02-10" },
  { workspaceId: "w1", code: "priority_support", name: "Priority support", kind: "monthly", priceInr: 1_500, quantity: 2, addedOn: new Date("2026-01-20T10:00:00Z") },
  { workspaceId: "w1", code: "priority_support", name: "Priority support", kind: "monthly", priceInr: 1_500, quantity: 1, addedOn: "2026-04-01" },
  { workspaceId: "w1", code: "booth_kit", name: "Booth kit", kind: "per_event", priceInr: 800, quantity: 3, addedOn: "2026-03-12T23:59:59Z" },
  { workspaceId: "w1", code: "booth_kit", name: "Booth kit", kind: "per_event", priceInr: 800, quantity: 5, addedOn: "2026-02-12" },
  { workspaceId: "w2", code: "booth_kit", name: "Booth kit", kind: "per_event", priceInr: 800, quantity: 1, addedOn: "2026-03-12" },
];

test("each charge kind counts in the right months: one-time and per event in the month added, monthly from then on", () => {
  const lines = chargesForMonth(CHARGES.filter((c) => c.workspaceId === "w1"), "2026-03");
  assert.deepEqual(
    lines.map((l) => [l.code, l.kind, l.quantity, l.unitPrice.paise, l.amount.paise, l.addedOn]),
    [
      ["priority_support", "monthly", 2, 150_000, 300_000, "2026-01-20"],
      ["onboarding", "one_time", 1, 500_000, 500_000, "2026-03-05"],
      ["booth_kit", "per_event", 3, 80_000, 240_000, "2026-03-12"],
    ],
  );
  assert.deepEqual(chargesForMonth(CHARGES.filter((c) => c.workspaceId === "w1"), "2026-01").map((l) => l.amount.paise), [300_000]);
  assert.deepEqual(chargesForMonth(CHARGES.filter((c) => c.workspaceId === "w1"), "2026-04").map((l) => [l.quantity, l.amount.paise]), [[2, 300_000], [1, 150_000]]);
  assert.deepEqual(chargesForMonth(CHARGES, "2025-12"), []);
  assert.throws(() => chargesForMonth([{ name: "x", kind: "one_time", priceInr: 1.5, quantity: 1, addedOn: "2026-03-01" }], "2026-03"), RangeError);
  assert.throws(() => chargesForMonth([{ name: "x", kind: "one_time", priceInr: 1, quantity: -1, addedOn: "2026-03-01" }], "2026-03"), RangeError);
});

const growth = { code: "growth", version: 1, name: "Growth", priceMonthlyInr: 2_999, displayOrder: 2 };

test("a workspace estimate: cost lines, total cost, plan price plus the month's charges, margin and margin percent", () => {
  const e = workspaceEstimate(
    { id: "w1", name: "Asha Exports", demo: false, plan: growth },
    "2026-03",
    {
      ai: { workspaceId: "w1", inputTokens: 10, outputTokens: 5, cost: p(158), models: [{ model: "m-pro", inputTokens: 10, outputTokens: 5, cost: p(158) }] },
      storage: { workspaceId: "w1", bytes: 42, cost: p(250) },
      stack: p(334),
    },
    CHARGES,
  );
  assert.deepEqual(e.lines.map((l) => [l.key, l.label, l.cost.paise]), [
    ["ai", "AI", 158],
    ["storage", "Storage", 250],
    ["stack", "Share of the stack", 334],
  ]);
  assert.equal(e.cost.paise, 742);
  assert.equal(e.storageBytes, 42);
  assert.equal(e.aiModels.length, 1);
  assert.equal(paiseOf(e.planPrice), 299_900);
  assert.equal(e.planRevenue.paise, 299_900);
  // Charges of w1 only: 3,000 + 5,000 + 2,400 rupees.
  assert.equal(e.chargeRevenue.paise, 1_040_000);
  assert.equal(e.revenue.paise, 1_339_900);
  assert.equal(e.margin.paise, 1_339_158);
  assert.equal(e.marginPercent, 99.9);
  assert.equal(e.revenueNote, null);
  for (const m of [e.cost, e.revenue, e.margin, e.planRevenue, e.chargeRevenue, ...e.lines.map((l) => l.cost)]) assert.equal(m.estimate, true);
});

test("no plan, an unpriced plan and a demo copy each say why there is no plan revenue", () => {
  const noPlan = workspaceEstimate({ id: "w1", name: "A", demo: false, plan: null }, "2026-03", { stack: p(100) }, CHARGES);
  assert.equal(noPlan.revenueNote, "no_plan");
  assert.equal(noPlan.planPrice, null);
  assert.equal(noPlan.revenue.paise, 1_040_000); // the charges still count
  const unpriced = workspaceEstimate({ id: "w9", name: "B", demo: false, plan: { ...growth, priceMonthlyInr: null } }, "2026-03", { stack: p(100) }, []);
  assert.equal(unpriced.revenueNote, "not_priced");
  assert.equal(unpriced.revenue.paise, 0);
  assert.equal(unpriced.margin.paise, -100);
  assert.equal(unpriced.marginPercent, null);
  const demo = workspaceEstimate({ id: "w1", name: "Demo", demo: true, plan: { code: "demo", version: 1, name: "Demo", priceMonthlyInr: 500 } }, "2026-03", { storage: { workspaceId: "w1", bytes: 1, cost: p(7) } }, CHARGES);
  assert.equal(demo.revenueNote, "demo");
  assert.equal(demo.planRevenue.paise, 0);
  assert.equal(demo.chargeRevenue.paise, 0);
  assert.equal(demo.charges.length, 3); // listed, not counted
  assert.equal(demo.revenue.paise, 0);
  assert.equal(demo.margin.paise, -7);
  assert.equal(demo.marginPercent, null);
});

test("margin percent has one decimal, halves away from zero", () => {
  assert.equal(marginPercent(1, 3), 33.3);
  assert.equal(marginPercent(2, 3), 66.7);
  assert.equal(marginPercent(1, 16), 6.3); // 6.25
  assert.equal(marginPercent(-1, 16), -6.3);
  assert.equal(marginPercent(-300, 100), -300);
  assert.equal(marginPercent(5, 0), null);
});

const W: CostingWorkspace[] = [
  { id: "w1", name: "Asha Exports", demo: false, plan: growth, createdAt: new Date("2026-01-02T00:00:00Z") },
  { id: "w2", name: "Bharat Tools", demo: false, plan: { code: "starter", version: 1, name: "Starter", priceMonthlyInr: 999, displayOrder: 1 } },
  { id: "w3", name: "Chitra Prints", demo: false, plan: null },
  { id: "d1", name: "Sharma Educational Supplies", demo: true, plan: { code: "demo", version: 1, name: "Demo", priceMonthlyInr: null, displayOrder: 0 } },
  { id: "w5", name: "Later Ltd", demo: false, plan: growth, createdAt: "2026-04-01" },
];

test("monthEstimate puts it together: shares by usage, totals with cost nobody carries, and every missing rate", () => {
  const m = monthEstimate({
    month: "2026-03",
    workspaces: W,
    aiUsage: [
      row("w1", "2026-03-10", "m-pro", 1_000, 500), // 75 paise
      row("w2", "2026-03-01", "m-pro", 1_000, 0), // 25 paise
      row("d1", "2026-03-02", "m-pro", 4_000, 0), // 100 paise, a demo copy
      row("gone", "2026-03-03", "m-pro", 2_000, 0), // 50 paise, a workspace not listed (purged)
    ],
    storage: [
      { workspaceId: "w1", bytes: BYTES_PER_GB }, // ₹3 in March: 300 paise
      { workspaceId: "w3", bytes: BYTES_PER_GB / 4 }, // 75 paise
    ],
    rates: RATES,
    charges: CHARGES,
  });
  assert.equal(m.label, ESTIMATE_LABEL);
  assert.deepEqual(m.workspaces.map((e) => e.workspaceId), ["w1", "w2", "w3", "d1"]); // w5 starts in April
  // Usage weights: w1 375, w2 25, w3 75 (475 in all) of ₹10,000: 789,473.68, 52,631.58, 157,894.74.
  assert.equal(m.stack.applied, "usage");
  assert.deepEqual(
    m.workspaces.map((e) => [e.workspaceId, e.lines.map((l) => l.cost.paise)]),
    [
      ["w1", [75, 300, 789_474]],
      ["w2", [25, 0, 52_631]],
      ["w3", [0, 75, 157_895]],
      ["d1", [100, 0, 0]],
    ],
  );
  assert.equal(m.workspaces.reduce((s, e) => s + (e.lines[2]?.cost.paise ?? 0), 0), 1_000_000);
  assert.deepEqual(
    m.workspaces.map((e) => [e.workspaceId, e.revenue.paise, e.margin.paise]),
    [
      ["w1", 1_339_900, 1_339_900 - 789_849],
      ["w2", 99_900 + 80_000, 179_900 - 52_656],
      ["w3", 0, -157_970],
      ["d1", 0, -100],
    ],
  );
  assert.equal(m.otherCost.paise, 50);
  assert.equal(m.totals.cost.paise, 789_849 + 52_656 + 157_970 + 100 + 50);
  assert.equal(m.totals.revenue.paise, 1_339_900 + 179_900);
  assert.equal(m.totals.margin.paise, m.totals.revenue.paise - m.totals.cost.paise);
  assert.deepEqual(m.missing, []);
  assert.equal(m.stack.rate.valueE4, 100_000_000);
});

test("monthEstimate with no rates reads every cost as 0 and lists the missing rates", () => {
  const m = monthEstimate({
    month: "2026-03",
    workspaces: W,
    aiUsage: [row("w1", "2026-03-10", "m-pro", 1_000, 500)],
    storage: [{ workspaceId: "w1", bytes: 10 }],
    rates: [],
    charges: [],
  });
  assert.equal(m.totals.cost.paise, 0);
  assert.equal(m.stack.applied, "even");
  assert.deepEqual(m.missing, [
    { kind: "ai_input_per_1k", model: "m-pro" },
    { kind: "ai_output_per_1k", model: "m-pro" },
    { kind: "storage_per_gb_month", model: null },
    { kind: "stack_fixed_month", model: null },
  ]);
  // Only demo copies: the fixed cost is left unshared and still counts in the total.
  const demoOnly = monthEstimate({ month: "2026-03", workspaces: W.filter((w) => w.demo), aiUsage: [], storage: [], rates: RATES, charges: [] });
  assert.equal(demoOnly.stack.applied, "none");
  assert.equal(demoOnly.otherCost.paise, 1_000_000);
  assert.equal(demoOnly.totals.cost.paise, 1_000_000);
});

test("the plan rollup groups by plan, then No plan, then demo copies, which bring no revenue", () => {
  const charges: WorkspaceChargeInput[] = [
    { workspaceId: "w3", name: "Booth kit", kind: "per_event", priceInr: 800, quantity: 2, addedOn: "2026-03-02" },
    { workspaceId: "d1", name: "Booth kit", kind: "per_event", priceInr: 800, quantity: 9, addedOn: "2026-03-02" },
  ];
  const ws: CostingWorkspace[] = [
    ...W,
    { id: "w6", name: "Devi Foods", demo: false, plan: { ...growth, version: 2, name: "Growth plus", priceMonthlyInr: 3_499 } },
    { id: "w7", name: "Esha Crafts", demo: false, plan: { ...growth, priceMonthlyInr: null } },
    { id: "d2", name: "Another demo copy", demo: true, plan: null },
  ];
  const m = monthEstimate({ month: "2026-03", workspaces: ws, aiUsage: [], storage: [], rates: [{ kind: "stack_fixed_month", model: null, valueInr: "100", effectiveFrom: "2026-01-01" }], charges });
  const rows = planRollup(m.workspaces);
  // ₹100 among w1, w2, w3, w6, w7 (ids in order w1, w2, w3, w6, w7): 2,000 paise each.
  assert.deepEqual(
    rows.map((r) => [r.key, r.group, r.label, r.workspaceCount, r.unpricedCount, r.planRevenue.paise, r.chargeRevenue.paise, r.revenue.paise, r.cost.paise, r.margin.paise]),
    [
      ["starter", "plan", "Starter", 1, 0, 99_900, 0, 99_900, 2_000, 97_900],
      ["growth", "plan", "Growth plus", 3, 1, 299_900 + 349_900, 0, 649_800, 6_000, 643_800],
      ["no_plan", "no_plan", NO_PLAN_GROUP, 1, 0, 0, 160_000, 160_000, 2_000, 158_000],
      ["demo", "demo", DEMO_GROUP, 2, 0, 0, 0, 0, 0, 0],
    ],
  );
  assert.equal(rows[0]?.marginPercent, 98);
  assert.equal(rows[3]?.marginPercent, null);
  assert.deepEqual(planRollup([]), []);
});

test("the statement estimate is the plan plus the month's charges, excluding GST, with the fixed label", () => {
  const s = statementEstimate(2_999, CHARGES.filter((c) => c.workspaceId === "w1"), "2026-03");
  assert.equal(paiseOf(s.plan), 299_900);
  assert.equal(s.priced, true);
  assert.equal(s.chargesTotal.paise, 1_040_000);
  assert.equal(s.total.paise, 1_339_900);
  assert.equal(s.charges.length, 3);
  assert.equal(s.label, "Estimate. You will receive an invoice separately.");
  assert.equal(STATEMENT_LABEL, s.label);
  assert.equal(s.gstNote, STATEMENT_GST_NOTE);
  assert.equal(formatRupees(s.total), "₹13,399");
  const unpriced = statementEstimate(null, [{ name: "Booth kit", kind: "per_event", priceInr: 800, quantity: 1, addedOn: "2026-03-01" }], "2026-03");
  assert.equal(unpriced.plan, null);
  assert.equal(unpriced.priced, false);
  assert.equal(unpriced.total.paise, 80_000);
  assert.equal(statementEstimate(0, [], "2026-03").total.paise, 0);
});

test("rupees are shown whole with Indian digit grouping, paise rounded half up", () => {
  assert.equal(formatRupees(12_345_600), "₹1,23,456");
  assert.equal(formatRupees(p(1_000_000_000)), "₹1,00,00,000");
  assert.equal(formatRupees(99_900), "₹999");
  assert.equal(formatRupees(0), "₹0");
  assert.equal(formatRupees(49), "₹0");
  assert.equal(formatRupees(50), "₹1");
  assert.equal(formatRupees(149), "₹1");
  assert.equal(formatRupees(150), "₹2");
  assert.equal(formatRupees(-150), "-₹2");
  assert.equal(formatRupees(-12_345_600), "-₹1,23,456");
  assert.throws(() => formatRupees(1.5), RangeError);
  assert.equal(formatRate(250), "₹0.025");
  assert.equal(formatRate(15_000_000), "₹1,500");
  assert.equal(formatRate(1), "₹0.0001");
});

test("CR2-R16.1: a month counts the monthly price; the yearly price is carried, never added; a yearly-only plan says so", () => {
  const both = workspaceEstimate({ id: "w9", name: "B", demo: false, plan: { ...growth, priceYearlyInr: 29_990 } }, "2026-03", {}, []);
  assert.deepEqual([both.revenueNote, both.planRevenue.paise, both.revenue.paise], [null, 299_900, 299_900]);
  const yearly = workspaceEstimate({ id: "w9", name: "B", demo: false, plan: { ...growth, priceMonthlyInr: null, priceYearlyInr: 29_990 } }, "2026-03", { stack: p(100) }, []);
  assert.deepEqual([yearly.revenueNote, yearly.planPrice, yearly.planRevenue.paise], ["yearly_only", null, 0]);
  const neither = workspaceEstimate({ id: "w9", name: "B", demo: false, plan: { ...growth, priceMonthlyInr: null, priceYearlyInr: null } }, "2026-03", {}, []);
  assert.equal(neither.revenueNote, "not_priced");
  const demo = workspaceEstimate({ id: "w1", name: "Demo", demo: true, plan: { code: "demo", version: 1, name: "Demo", priceMonthlyInr: null, priceYearlyInr: 100 } }, "2026-03", {}, []);
  assert.equal(demo.revenueNote, "demo");
  // The owner's statement: the yearly price is returned for the page and left out of the total.
  const s = statementEstimate(2_999, [], "2026-03", 29_990);
  assert.deepEqual([paiseOf(s.plan), paiseOf(s.planYearly), s.total.paise], [299_900, 2_999_000, 299_900]);
  const only = statementEstimate(null, [], "2026-03", 29_990);
  assert.deepEqual([only.plan, only.priced, paiseOf(only.planYearly), only.total.paise], [null, false, 2_999_000, 0]);
  assert.equal(statementEstimate(2_999, [], "2026-03").planYearly, null, "the yearly price is optional");
});
