// View-model for the operator console Service charges tab (CR-01 task 65.1; CR1-R58.1, CR1-R58.3). Pure.
// The catalogue of flat charges: code, name, description, kind (one-time, monthly or per event), the price in whole rupees
// excluding GST and the state. A draft or published charge can be edited (a published charge keeps a price; charges already
// added to workspaces keep the price copied then); a draft with a price can be published; a draft or published charge can be
// retired. Only published charges can be added to a workspace (the Workspaces tab). The forms post to
// /api/ops/service-charges (src/ops/console-actions.ts), which answers 303 back here with a fixed code.
import type { ChargeKind, OpsServiceCharge, PlanState } from "../ops/pg-store.ts";
import { DESCRIPTION_MAX, NAME_MAX } from "../ops/console-forms.ts";
import { codeText, COMMON_ERRORS, GST_WORDS, KIND_LABELS, rupeesText, STATE_LABELS, STATE_PILLS } from "./ops-catalogue.ts";
import { countText } from "./ops-format.ts";

export const CHARGES_PATH = "/ops/service-charges";

export const CHARGE_NOTICES = {
  charge_created: "The service charge was created as a draft. Give it a price, then publish it.",
  charge_saved: "The service charge was saved. Charges already added to workspaces keep the price they were added at.",
  charge_published: "The service charge is published. It can now be added to workspaces and shows on /pricing.",
  charge_retired: "The service charge is retired. It can no longer be added; charges already added stay.",
} as const;
export type ChargeNotice = keyof typeof CHARGE_NOTICES;

export const CHARGE_ERRORS = {
  ...COMMON_ERRORS,
  bad_code: "The code must start with a lower-case letter and have 2 to 32 lower-case letters, digits or underscores.",
  bad_name: `The name must be 1 to ${NAME_MAX.charge} characters on one line.`,
  bad_description: `The description must be at most ${DESCRIPTION_MAX.charge} characters on one line.`,
  bad_kind: "Choose one-time, monthly or per event.",
  bad_price: "The price is whole rupees excluding GST: digits only, with no commas, paise or sign. Leave it blank while it is not set.",
  duplicate: "A service charge with this code exists already, so none was made. Choose another code.",
  no_price: "A service charge needs a price to be published, and a published charge keeps one, so nothing was changed.",
  not_draft: "Only a draft can be published, so nothing was changed.",
  retired: "This service charge is retired, so it cannot change.",
  no_charge: "That service charge no longer exists, so nothing was changed.",
} as const;
export type ChargeError = keyof typeof CHARGE_ERRORS;

export const chargeNoticeText = (code: string | undefined): string | null => codeText(CHARGE_NOTICES, code);
export const chargeErrorText = (code: string | undefined): string | null => codeText(CHARGE_ERRORS, code);

export const KIND_CHOICES: readonly { value: ChargeKind; label: string }[] = (["one_time", "monthly", "per_event"] as const).map((k) => ({ value: k, label: KIND_LABELS[k] }));

export interface ChargeView {
  id: string;
  code: string;
  name: string;
  description: string;
  kind: ChargeKind;
  kindLabel: string;
  price: string;
  state: PlanState;
  stateLabel: string;
  pill: string;
  canEdit: boolean;
  canPublish: boolean;
  canRetire: boolean;
  form: { name: string; description: string; kind: ChargeKind; price: string };
}

export interface ChargesView {
  charges: ChargeView[];
  sentence: string;
  empty: string | null;
  notice: string | null;
  error: string | null;
}

export const chargePriceText = (inr: number | null): string => (inr === null ? "No price yet" : `${rupeesText(inr)}, ${GST_WORDS}`);

export function chargesView(charges: readonly OpsServiceCharge[], query: { notice?: string; error?: string }): ChargesView {
  const published = charges.filter((c) => c.state === "published").length;
  return {
    charges: charges.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      description: c.description,
      kind: c.kind,
      kindLabel: KIND_LABELS[c.kind],
      price: chargePriceText(c.priceInr),
      state: c.state,
      stateLabel: STATE_LABELS[c.state],
      pill: STATE_PILLS[c.state],
      canEdit: c.state !== "retired",
      canPublish: c.state === "draft" && c.priceInr !== null,
      canRetire: c.state !== "retired",
      form: { name: c.name, description: c.description, kind: c.kind, price: c.priceInr === null ? "" : String(c.priceInr) },
    })),
    sentence:
      charges.length === 0
        ? "There are no service charges yet."
        : `${charges.length === 1 ? "1 service charge" : `${countText(charges.length)} service charges`}, of which ${published === 1 ? "1 is" : `${countText(published)} are`} published. Prices are whole rupees excluding GST.`,
    empty: charges.length === 0 ? "There are no service charges yet. Create the first one below." : null,
    notice: chargeNoticeText(query.notice),
    error: chargeErrorText(query.error),
  };
}
