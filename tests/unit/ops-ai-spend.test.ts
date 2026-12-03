// CR-01 task 59.1 (CR1-R54.3): the AI spend tab view-model. The from/to window (default the last 30 UTC days; strict
// validation with fixed messages and nothing from the URL echoed), tokens and the estimated cost by day, by purpose and model
// and per workspace, the Simulators costing nothing, and the daily ceiling. CR-01 task 64.1 (CR1-R57.1, CR1-R57.3): the costs
// come from src/ops/costing.ts at the Unit costs tab's rates per model and day, or the config's while the tab has none, and the
// note says which.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AI_SPEND_ERRORS, aiSpendView, MAX_DAYS, parseAiSpendWindow } from "../../src/views/ops-ai-spend.ts";
import type { OpsAiUsageRow, OpsUnitCost, OpsWorkspaceSummary } from "../../src/ops/pg-store.ts";
import { AI_RATE_SOURCE_WORDS, costingRates } from "../../src/ops/unit-cost-rates.ts";

const NOW = new Date("2026-12-03T10:00:00Z");
/** The config's rates, with no unit_costs row. */
const RATES = costingRates([], { inputPer1kInr: 0.25, outputPer1kInr: 1.25 });

test("the default window is the last 30 UTC days up to today", () => {
  assert.deepEqual(parseAiSpendWindow({}, NOW), { from: "2026-11-04", to: "2026-12-03", isDefault: true, error: null });
  assert.deepEqual(parseAiSpendWindow({ from: "", to: "" }, NOW).isDefault, true);
});

test("a valid window, and one side alone keeps the default for the other", () => {
  assert.deepEqual(parseAiSpendWindow({ from: "2026-01-01", to: "2026-01-31" }, NOW), { from: "2026-01-01", to: "2026-01-31", isDefault: false, error: null });
  assert.deepEqual(parseAiSpendWindow({ from: "2026-12-01" }, NOW), { from: "2026-12-01", to: "2026-12-03", isDefault: false, error: null });
  assert.deepEqual(parseAiSpendWindow({ to: "2026-06-30" }, NOW), { from: "2026-06-01", to: "2026-06-30", isDefault: false, error: null });
  // A leap year is the longest window.
  assert.equal(parseAiSpendWindow({ from: "2024-01-01", to: "2024-12-31" }, NOW).error, null);
});

test("refused windows fall back to the default with one fixed message", () => {
  const cases: [Record<string, string>, keyof typeof AI_SPEND_ERRORS][] = [
    [{ from: "2026-02-30" }, "bad_day"],
    [{ from: "yesterday" }, "bad_day"],
    [{ to: "2026-12-03<script>" }, "bad_day"],
    [{ from: "2026-12-02", to: "2026-12-01" }, "order"],
    [{ to: "2026-12-04" }, "future"],
    [{ from: "2025-01-01", to: "2026-01-02" }, "too_long"],
  ];
  for (const [q, error] of cases) {
    const w = parseAiSpendWindow(q, NOW);
    assert.equal(w.error, error, JSON.stringify(q));
    assert.equal(w.isDefault, true);
    assert.equal(w.from, "2026-11-04");
  }
  for (const text of Object.values(AI_SPEND_ERRORS)) assert.ok(!text.includes("!") && text.endsWith("instead."));
  assert.ok(AI_SPEND_ERRORS.too_long.includes(String(MAX_DAYS)));
});

const ws = (id: string, name: string, extra: Partial<OpsWorkspaceSummary> = {}): OpsWorkspaceSummary => ({
  id,
  name,
  planCode: null,
  planVersion: null,
  priceMonthlyInr: null,
  memberCount: 1,
  createdAt: NOW,
  sandbox: false,
  demo: false,
  ...extra,
});
const row = (workspaceId: string, day: string, purpose: string, model: string, inputTokens: number, outputTokens: number, calls = 1): OpsAiUsageRow => ({
  workspaceId,
  day,
  purpose,
  model,
  inputTokens,
  outputTokens,
  calls,
});

test("tokens and estimated cost by day, purpose and model, and per workspace, with the ceiling", () => {
  const rows = [
    row("w1", "2026-12-01", "chat_extract", "anthropic.claude", 4000, 1000, 2),
    row("w1", "2026-12-02", "chat_extract", "anthropic.claude", 80_000, 30_000, 5),
    row("w2", "2026-12-02", "card_read", "simulator", 5000, 500, 3),
    row("gone", "2026-12-02", "card_read", "anthropic.claude", 1000, 0, 1),
  ];
  const window = parseAiSpendWindow({}, NOW);
  const v = aiSpendView(rows, [ws("w1", "Sharma Supplies"), ws("w2", "Demo traders", { demo: true })], window, RATES, 100_000);
  // 4000 * 0.25/1000 + 1000 * 1.25/1000 = 2.25; 80000 * 0.25/1000 + 30000 * 1.25/1000 = 57.5; the Simulator 0; 1000 * 0.25/1000 = 0.25.
  assert.deepEqual(v.totals, { calls: "11", input: "90,000", output: "31,500", tokens: "1,21,500", cost: "₹60" });
  assert.deepEqual(
    v.byDay.map((d) => [d.day, d.tokens, d.cost]),
    [
      ["2026-12-02", "1,16,500", "₹57.75"],
      ["2026-12-01", "5,000", "₹2.25"],
    ],
  );
  assert.deepEqual(
    v.byPurpose.map((p) => [p.purpose, p.model, p.tokens, p.cost]),
    [
      ["Read from WhatsApp chats", "anthropic.claude", "1,15,000", "₹59.75"],
      ["Card photos read", "Simulator", "5,500", "₹0"],
      ["Card photos read", "anthropic.claude", "1,000", "₹0.25"],
    ],
  );
  assert.deepEqual(
    v.byWorkspace.map((w) => [w.name, w.tag, w.tokens, w.cost, w.busiestDay, w.atCeiling]),
    [
      ["Sharma Supplies", null, "1,15,000", "₹59.75", "1,10,000 tokens, 110% of the ceiling", true],
      ["Demo traders", "Demo copy", "5,500", "₹0", "5,500 tokens, 6% of the ceiling", false],
      ["A workspace that no longer exists", null, "1,000", "₹0.25", "1,000 tokens, 1% of the ceiling", false],
    ],
  );
  assert.equal(v.ceiling, "1,00,000");
  assert.match(v.ceilingNote, /1,00,000 tokens that day \(AI_DAILY_TOKEN_BUDGET\)/);
  assert.match(v.costNote, /^Estimate/);
  assert.ok(v.costNote.includes(AI_RATE_SOURCE_WORDS.config), "says the rates come from the config");
  assert.equal(v.empty, null);
  assert.equal(v.windowText, "Wed 4 Nov 2026 to Thu 3 Dec 2026");
});

test("no calls in the window is said in words; a refused window carries its message", () => {
  const w = parseAiSpendWindow({ from: "nope" }, NOW);
  const v = aiSpendView([], [], w, costingRates([], { inputPer1kInr: 0, outputPer1kInr: 0 }), 100_000);
  assert.equal(v.empty, "No AI calls were recorded from Wed 4 Nov 2026 to Thu 3 Dec 2026.");
  assert.equal(v.error, AI_SPEND_ERRORS.bad_day);
  assert.ok(v.costNote.includes(AI_RATE_SOURCE_WORDS.none));
  assert.equal(aiSpendView([], [], parseAiSpendWindow({ from: "2026-12-01", to: "2026-12-01" }, NOW), RATES, 1).empty, "No AI calls were recorded on Tue 1 Dec 2026.");
});

test("a ceiling of 0 marks any use as at the ceiling", () => {
  const v = aiSpendView([row("w1", "2026-12-01", "chat_extract", "simulator", 1, 0)], [ws("w1", "A")], parseAiSpendWindow({}, NOW), RATES, 0);
  assert.equal(v.byWorkspace[0]?.atCeiling, true);
  assert.equal(v.byWorkspace[0]?.busiestDay, "1 tokens, the ceiling is 0");
});

const uc = (key: OpsUnitCost["key"], model: string | null, valueInr: number, effectiveFrom: string): OpsUnitCost => ({
  id: `${key}-${model}-${effectiveFrom}`,
  key,
  model,
  valueInr,
  effectiveFrom,
  sharing: null,
  createdAt: NOW,
});

test("with AI rates on the Unit costs tab, each row is priced at its model's rate in force on its day; a model with none is named", () => {
  const rates = costingRates(
    [
      uc("ai_input_per_1k_tokens", "anthropic.claude", 1, "2026-11-01"),
      uc("ai_output_per_1k_tokens", "anthropic.claude", 2, "2026-11-01"),
      // From 2 December the input rate doubles.
      uc("ai_input_per_1k_tokens", "anthropic.claude", 2, "2026-12-02"),
    ],
    { inputPer1kInr: 0.25, outputPer1kInr: 1.25 },
  );
  assert.equal(rates.aiSource, "unit_costs");
  const rows = [
    row("w1", "2026-12-01", "chat_extract", "anthropic.claude", 1000, 1000),
    row("w1", "2026-12-02", "chat_extract", "anthropic.claude", 1000, 1000),
    row("w1", "2026-12-02", "chat_extract", "other.model", 1000, 0),
  ];
  const v = aiSpendView(rows, [ws("w1", "Sharma Supplies")], parseAiSpendWindow({}, NOW), rates, 100_000);
  // 1 + 2 on the 1st, 2 + 2 on the 2nd; the other model has no rate and counts ₹0.
  assert.deepEqual(
    v.byDay.map((d) => [d.day, d.cost]),
    [
      ["2026-12-02", "₹4"],
      ["2026-12-01", "₹3"],
    ],
  );
  assert.equal(v.totals.cost, "₹7");
  assert.ok(v.costNote.includes(AI_RATE_SOURCE_WORDS.unit_costs));
  assert.match(v.costNote, /AI cost per 1,000 input tokens for other\.model: no rate is in force/);
});
