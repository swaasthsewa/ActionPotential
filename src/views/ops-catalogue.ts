// Shared words of the operator console's catalogue tabs (CR-01 tasks 62.1, 63.1, 64.1, 65.1, 65.2; CR1-R55.1, CR1-R58.1,
// CR1-R57.3): the state and kind labels, prices in whole rupees excluding GST, plan version titles, and the lookup that turns a
// fixed ?notice= or ?error= code into its fixed words (nothing from the URL is ever shown). Pure.
import { formatRupees } from "../ops/costing.ts";
import type { ChargeKind, OpsPlanVersion, PlanState } from "../ops/pg-store.ts";

export const STATE_LABELS: Readonly<Record<PlanState, string>> = { draft: "Draft", published: "Published", retired: "Retired" };
/** The word is always shown in the pill, so colour is never the only signal. */
export const STATE_PILLS: Readonly<Record<PlanState, string>> = { draft: "pill sun", published: "pill leaf", retired: "pill glass" };

export const KIND_LABELS: Readonly<Record<ChargeKind, string>> = { one_time: "One-time", monthly: "Monthly", per_event: "Per event" };

export const GST_WORDS = "excluding GST";

/** Whole rupees as the console shows a price: "₹1,499". */
export const rupeesText = (inr: number): string => formatRupees(inr * 100);

/** "₹1,499 a month, excluding GST", or "No price" while a version has none. */
export function priceText(inr: number | null, per: "a month" | "a year" | null): string {
  if (inr === null) return "No price";
  return `${rupeesText(inr)}${per ? ` ${per}` : ""}, ${GST_WORDS}`;
}

/**
 * A plan's prices in words (CR2-R16.1): "₹1,499 a month or ₹14,990 a year", "₹1,499 a month", "₹14,990 a year", or null when the
 * plan has neither. No billing period is recorded for a workspace, so both prices are shown and neither is picked.
 */
export function planPricesText(monthlyInr: number | null, yearlyInr: number | null | undefined): string | null {
  const parts = [monthlyInr === null ? null : `${rupeesText(monthlyInr)} a month`, yearlyInr === null || yearlyInr === undefined ? null : `${rupeesText(yearlyInr)} a year`].filter((x): x is string => x !== null);
  return parts.length === 0 ? null : parts.join(" or ");
}

/** "Starter, version 2". */
export const versionTitle = (p: Pick<OpsPlanVersion, "name" | "version">): string => `${p.name}, version ${p.version}`;

/** The fixed words for a code of `map`, or null for a missing or unknown code. */
export function codeText<T extends Record<string, string>>(map: T, code: string | undefined): string | null {
  return code !== undefined && Object.hasOwn(map, code) ? map[code as keyof T] : null;
}

/** The words every catalogue tab uses for a refusal it does not name itself. */
export const COMMON_ERRORS = {
  bad_request: "That request was not complete, so nothing was changed. Try again from this page.",
  not_operator: "Your operator account is disabled, so nothing was changed.",
  failed: "The change could not be saved right now, so nothing was changed. Try again in a moment.",
} as const;
