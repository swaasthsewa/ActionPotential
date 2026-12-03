// View-model for the operator console Unit costs tab (CR-01 task 64.1; CR1-R57.1, CR1-R57.3). Pure.
// Input: every unit_costs row (by key, model and newest effective date first), the config's AI rates (the fallback while no
// AI rate is entered, src/ops/unit-cost-rates.ts) and this UTC month. One list per key and model: each rate with its value
// and effective date, and which one is in force this month, worked out by src/ops/costing.ts (rateForMonth: the rate in force
// on the month's last day; for AI rates the latest on or before each usage day). Rates are entered, never edited: a new rate
// is a new row with a later effective date. "Add a rate" posts to /api/ops/unit-costs (src/ops/console-actions.ts).
import { formatRate, monthEnd, rateE4, rateForMonth, UNIT_COST_LABELS } from "../ops/costing.ts";
import { UNIT_COST_KEYS, type CostSharing, type OpsUnitCost, type UnitCostKey } from "../ops/pg-store.ts";
import { MODEL_MAX } from "../ops/console-forms.ts";
import { AI_RATE_SOURCE_WORDS, costingRates, KIND_OF_KEY, type ConfigAiRates } from "../ops/unit-cost-rates.ts";
import { codeText, COMMON_ERRORS } from "./ops-catalogue.ts";
import { monthWords, utcDayWords } from "./ops-format.ts";

export const UNIT_COSTS_PATH = "/ops/unit-costs";

export const UNIT_COST_NOTICES = {
  unit_cost_added: "The rate was added. Estimates on the Workspaces and AI spend tabs use it from its effective date.",
} as const;
export type UnitCostNotice = keyof typeof UNIT_COST_NOTICES;

export const UNIT_COST_ERRORS = {
  ...COMMON_ERRORS,
  bad_key: "Choose what the rate is for.",
  bad_model: `An AI rate needs the model id it is for, at most ${MODEL_MAX} characters on one line. Storage and the fixed monthly cost take no model.`,
  bad_rate: "Enter the rate in rupees: digits with up to 4 decimals, for example 0.025, with no commas or sign.",
  bad_day: "The effective date must be a real day from 2000 to 2099.",
  bad_sharing: "The fixed monthly cost needs a sharing rule, even or by usage. The other rates take none.",
  duplicate: "A rate for this key, model and effective date exists already, so nothing was added. Rates are never edited: enter a new one with a later date.",
} as const;
export type UnitCostError = keyof typeof UNIT_COST_ERRORS;

export const unitCostNoticeText = (code: string | undefined): string | null => codeText(UNIT_COST_NOTICES, code);
export const unitCostErrorText = (code: string | undefined): string | null => codeText(UNIT_COST_ERRORS, code);

export const KEY_LABELS: Readonly<Record<UnitCostKey, string>> = {
  ai_input_per_1k_tokens: UNIT_COST_LABELS.ai_input_per_1k,
  ai_output_per_1k_tokens: UNIT_COST_LABELS.ai_output_per_1k,
  storage_per_gb_month: UNIT_COST_LABELS.storage_per_gb_month,
  fixed_monthly: UNIT_COST_LABELS.stack_fixed_month,
};

export const SHARING_LABELS: Readonly<Record<CostSharing, string>> = {
  even: "Shared evenly among the active workspaces",
  usage: "Shared by each workspace's share of AI and storage cost",
};

export const KEY_CHOICES: readonly { value: UnitCostKey; label: string }[] = UNIT_COST_KEYS.map((k) => ({ value: k, label: KEY_LABELS[k] }));
export const SHARING_CHOICES: readonly { value: CostSharing; label: string }[] = (["even", "usage"] as const).map((s) => ({ value: s, label: SHARING_LABELS[s] }));

export type RateStatus = "in_force" | "later" | "replaced";
export const STATUS_WORDS: Readonly<Record<RateStatus, string>> = {
  in_force: "In force this month",
  later: "Starts after this month",
  replaced: "Replaced by a later rate",
};

export interface UnitCostRowView {
  id: string;
  value: string;
  effectiveFrom: string;
  effectiveWords: string;
  sharing: string | null;
  status: RateStatus;
  statusText: string;
}

export interface UnitCostGroupView {
  /** key and model, for the element id. */
  id: string;
  key: UnitCostKey;
  label: string;
  model: string | null;
  rows: UnitCostRowView[];
}

export interface UnitCostsView {
  month: string;
  groups: UnitCostGroupView[];
  empty: string | null;
  aiSource: string;
  /** The first day of the month, the form's default effective date. */
  defaultDay: string;
  notice: string | null;
  error: string | null;
}

const groupId = (key: UnitCostKey, model: string | null): string => `${key}-${(model ?? "all").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;

export function unitCostsView(rows: readonly OpsUnitCost[], config: ConfigAiRates, month: string, query: { notice?: string; error?: string }): UnitCostsView {
  const { rates, aiSource } = costingRates(rows, config);
  const end = monthEnd(month);
  const groups = new Map<string, UnitCostGroupView>();
  for (const key of UNIT_COST_KEYS) {
    const mine = rows.filter((r) => r.key === key).sort((a, b) => (a.model ?? "").localeCompare(b.model ?? "") || b.effectiveFrom.localeCompare(a.effectiveFrom));
    for (const r of mine) {
      const id = groupId(key, r.model);
      const g = groups.get(id) ?? { id, key, label: KEY_LABELS[key], model: r.model, rows: [] };
      // The table's rates only: the config fallback is never a row here.
      const inForce = rateForMonth(rates, KIND_OF_KEY[key], month, r.model);
      const status: RateStatus = r.effectiveFrom > end ? "later" : inForce.effectiveFrom === r.effectiveFrom ? "in_force" : "replaced";
      g.rows.push({
        id: r.id,
        value: formatRate(rateE4(r.valueInr)),
        effectiveFrom: r.effectiveFrom,
        effectiveWords: utcDayWords(r.effectiveFrom),
        sharing: r.sharing ? SHARING_LABELS[r.sharing] : null,
        status,
        statusText: STATUS_WORDS[status],
      });
      groups.set(id, g);
    }
  }
  return {
    month: monthWords(month),
    groups: [...groups.values()],
    empty: rows.length === 0 ? "No unit cost is entered yet. Every cost estimate counts AI at the config rates, if any, and storage and the stack as ₹0." : null,
    aiSource: AI_RATE_SOURCE_WORDS[aiSource],
    defaultDay: `${month}-01`,
    notice: unitCostNoticeText(query.notice),
    error: unitCostErrorText(query.error),
  };
}
