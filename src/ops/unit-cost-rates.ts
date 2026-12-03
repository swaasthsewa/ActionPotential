// The bridge from the store's unit_costs rows to the costing maths (CR-01 task 64.1; CR1-R57.1, CR1-R57.3, CR1-R54.3,
// CR1-R54.6). Pure. src/ops/pg-store.ts names the unit cost keys as migration 0036 stores them; src/ops/costing.ts names its
// unit kinds for the maths. This is the one mapping between the two, so a page never builds a UnitCostRate by hand.
//
// Which AI rates are used. The Operator enters AI rates per model on the Unit costs tab. Until at least one AI rate is entered
// there, the console falls back to the rates of the config (AI_COST_PER_1K_INPUT_INR and AI_COST_PER_1K_OUTPUT_INR, one pair
// for every model, ratesFromConfig), so the AI spend and Workspaces tabs keep their estimate from before phase M. Once any AI
// rate is in the table, the table alone decides the AI rates: a model with no rate there then counts as ₹0 and is named in the
// page's "missing" list, rather than being priced at a config rate the Operator may have meant to replace. Storage and the
// fixed monthly cost come only from the table. aiSource says which source was used, so the page can say it.
import { ratesFromConfig, type UnitCostKind, type UnitCostRate } from "./costing.ts";
import type { OpsUnitCost, UnitCostKey } from "./pg-store.ts";

export const KIND_OF_KEY: Readonly<Record<UnitCostKey, UnitCostKind>> = {
  ai_input_per_1k_tokens: "ai_input_per_1k",
  ai_output_per_1k_tokens: "ai_output_per_1k",
  storage_per_gb_month: "storage_per_gb_month",
  fixed_monthly: "stack_fixed_month",
};

export type UnitCostRow = Pick<OpsUnitCost, "key" | "model" | "valueInr" | "effectiveFrom" | "sharing">;

/** One unit_costs row as a costing rate. The AI kinds keep their model; the fixed monthly cost keeps its sharing rule. */
export function toCostingRate(row: UnitCostRow): UnitCostRate {
  const kind = KIND_OF_KEY[row.key];
  const ai = kind === "ai_input_per_1k" || kind === "ai_output_per_1k";
  const rate: UnitCostRate = { kind, model: ai ? row.model : null, valueInr: row.valueInr, effectiveFrom: row.effectiveFrom };
  if (kind === "stack_fixed_month") rate.shareRule = row.sharing === "usage" ? "usage" : "even";
  return rate;
}

/** unit_costs: at least one AI rate is entered. config: none is, and the config has a rate above 0. none: neither. */
export type AiRateSource = "unit_costs" | "config" | "none";

export interface CostingRates {
  rates: UnitCostRate[];
  aiSource: AiRateSource;
}

export interface ConfigAiRates {
  inputPer1kInr: number;
  outputPer1kInr: number;
}

const isAiKey = (k: UnitCostKey): boolean => k === "ai_input_per_1k_tokens" || k === "ai_output_per_1k_tokens";

/** The rates for the costing maths, from the table and, while it has no AI rate, the config's AI rates (see the header). */
export function costingRates(rows: readonly UnitCostRow[], config: ConfigAiRates): CostingRates {
  const table = rows.map(toCostingRate);
  if (rows.some((r) => isAiKey(r.key))) return { rates: table, aiSource: "unit_costs" };
  const fromConfig = ratesFromConfig(config);
  return { rates: [...table, ...fromConfig], aiSource: fromConfig.length > 0 ? "config" : "none" };
}

export const AI_RATE_SOURCE_WORDS: Readonly<Record<AiRateSource, string>> = {
  unit_costs: "AI rates come from the Unit costs tab, per model and effective date.",
  config:
    "AI rates come from the config (AI_COST_PER_1K_INPUT_INR and AI_COST_PER_1K_OUTPUT_INR, one pair for every model), because no AI rate is entered on the Unit costs tab yet.",
  none: "No AI rate is entered on the Unit costs tab and the config sets none, so AI calls count as ₹0.",
};
