// "Edit deal value" on the person page (CR-02 W2-C5; CR2-R20.4). Pure: the form's words, its view and the POST action behind
// /api/opportunities/[id]/value. The write is setDealValue (src/modules/pipeline/pg-store.ts): one transaction with its audit
// row. The browser goes back to the person page with ?done=value_saved or ?error=value_<code>, mapped to the fixed words here.
import type { DealValueResult } from "../modules/pipeline/pg-store.ts";
import { DEAL_VALUE_MAX_CHARS, parseRupees, rupeeFieldText } from "../modules/pipeline/deal-value.ts";
import { formatInr } from "./money.ts";

export const DEAL_VALUE_ANCHOR = "deal-value";
export const DEAL_VALUE_FIELD = "value";

export const DEAL_VALUE_ERRORS = {
  value_bad: "Type the value in rupees, for example 4,85,000, up to ₹100 crore. Nothing was changed.",
  value_gone: "That deal is no longer open, so its value was not changed.",
  value_unavailable: "The value could not be saved right now. Nothing was changed. Try again later.",
} as const;
export type DealValueErrorCode = keyof typeof DEAL_VALUE_ERRORS;
export const DEAL_VALUE_DONE = { value_saved: "Deal value saved.", value_same: "The deal already had that value. Nothing was changed." } as const;
export type DealValueDoneCode = keyof typeof DEAL_VALUE_DONE;

const pick = <T extends Record<string, string>>(t: T, code: string | undefined): string | null => (code !== undefined && Object.hasOwn(t, code) ? t[code as keyof T] : null);
export const dealValueErrorMessage = (code: string | undefined): string | null => pick(DEAL_VALUE_ERRORS, code);
export const dealValueDoneMessage = (code: string | undefined): string | null => pick(DEAL_VALUE_DONE, code);

export interface DealValueView {
  heading: string;
  /** The current value in words, for example "Quoted now: ₹4,85,000", or that none is set. */
  current: string;
  /** Null when the person has no open deal: the line says so and no form is shown. */
  form: { action: string; value: string; label: string; hint: string; submit: string; maxLength: number; back: string } | null;
}

export function dealValueView(personId: string, deal: { id: string; valueMinor: number | null } | null): DealValueView {
  const heading = "Deal value";
  if (!deal) return { heading, current: "No open deal. A deal starts when you add a quote or move them on the Pipeline.", form: null };
  return {
    heading,
    current: deal.valueMinor === null ? "No value is set for the open deal yet." : `Quoted now: ${formatInr(deal.valueMinor)}`,
    form: {
      action: `/api/opportunities/${encodeURIComponent(deal.id)}/value`,
      value: rupeeFieldText(deal.valueMinor),
      label: "Value in ₹",
      hint: "Clear the field to remove the value.",
      submit: "Save value",
      maxLength: DEAL_VALUE_MAX_CHARS,
      back: `/people/${personId}`,
    },
  };
}

const PERSON_PATH = /^\/people\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only a person page path exactly; anything else goes to /pipeline. */
export const dealValueBack = (v: unknown): string => (typeof v === "string" && PERSON_PATH.test(v) ? v.toLowerCase() : "/pipeline");

export interface DealValueDeps {
  save(opportunityId: string, valueMinor: number | null): Promise<DealValueResult>;
  onError?(e: unknown): void;
}

export async function dealValueAction(deps: DealValueDeps, opportunityId: string, form: { value?: unknown; back?: unknown }): Promise<{ location: string }> {
  const back = dealValueBack(form.back);
  const to = (q: string): { location: string } => ({ location: `${back}?${q}#${DEAL_VALUE_ANCHOR}` });
  const parsed = parseRupees(typeof form.value === "string" ? form.value : "");
  if (!parsed.ok) return to("error=value_bad");
  try {
    const r = await deps.save(opportunityId, parsed.minor);
    if (!r.ok) return to("error=value_gone");
    return to(r.changed ? "done=value_saved" : "done=value_same");
  } catch (e) {
    deps.onError?.(e);
    return to("error=value_unavailable");
  }
}
