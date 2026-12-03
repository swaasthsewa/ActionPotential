// Strict readers for the operator console's form fields (CR-01 tasks 62.1, 63.1, 64.1, 65.1, 65.2; CR1-R55.1, CR1-R56.1,
// CR1-R57.1, CR1-R58.1, CR1-R59.2). Pure. Each reader takes the raw form value (a string, or undefined when the field was not
// sent) and answers the parsed value or INVALID. A route never shows the raw value back: a refusal is a fixed code, and the
// page shows fixed words for it (src/views/ops-*.ts).
//   * Codes: a lower-case letter, then 1 to 31 lower-case letters, digits or underscores (the plans and service_charges check).
//   * Single-line text: trimmed, within the length, no control characters. Multi-line text (features, notes) allows newlines.
//   * Whole rupees: digits only (no commas, no paise, no sign), at most 9 digits. A blank optional price is "no price" (null).
//   * Rates: rupees with up to 4 decimals, at most 10 whole digits (unit_costs.value numeric(14, 4)).
//   * Days: a real calendar day YYYY-MM-DD from the year 2000 to 2099.
//   * Limit values: a whole number of 0 or more, at most 12 digits.
import { isLimitMode, LIMIT_KEYS, type Limit, type LimitKey, type PlanLimits } from "../platform/limits/index.ts";
import { isRealDay } from "../views/ops-format.ts";
import { PLAN_FEATURE_MAX_CHARS, PLAN_MAX_FEATURES, UNIT_COST_KEYS, type ChargeKind, type CostSharing, type UnitCostKey } from "./pg-store.ts";

export const INVALID = Symbol("invalid");
export type Parsed<T> = T | typeof INVALID;

/** A form as plain first values; a file or a missing field is undefined. */
export type FormFields = Record<string, string | undefined>;

/** The posted form's text fields, first value of each. A body that is not a form reads as no fields (a bad_request answer). */
export async function readForm(req: Request): Promise<FormFields> {
  let data: FormData;
  try {
    data = await req.formData();
  } catch {
    return {};
  }
  const out: FormFields = {};
  for (const [k, v] of data.entries()) if (typeof v === "string" && !(k in out)) out[k] = v;
  return out;
}

const CODE = /^[a-z][a-z0-9_]{1,31}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f]/;
const CONTROL_EXCEPT_LINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export const NAME_MAX = { plan: 60, charge: 80 } as const;
export const DESCRIPTION_MAX = { plan: 200, charge: 300 } as const;
export const MODEL_MAX = 200;
/** ops_add_charge and workspace_charges allow up to 300 characters; ops_close_plan_request up to 1000. */
export const CHARGE_NOTE_MAX = 300;
export const OPERATOR_NOTE_MAX = 1000;
export const QUANTITY_MAX = 1000;
export const PRICE_MAX_DIGITS = 9;
export const LIMIT_MAX_DIGITS = 12;

export function code(raw: string | undefined): Parsed<string> {
  return raw !== undefined && CODE.test(raw) ? raw : INVALID;
}

export function uuid(raw: string | undefined): Parsed<string> {
  return raw !== undefined && UUID.test(raw) ? raw.toLowerCase() : INVALID;
}

/** Trimmed single-line text of `min` to `max` characters. */
export function line(raw: string | undefined, min: number, max: number): Parsed<string> {
  if (raw === undefined) return min === 0 ? "" : INVALID;
  const v = raw.trim();
  return v.length >= min && v.length <= max && !CONTROL.test(v) ? v : INVALID;
}

/** Optional multi-line text: blank is null; otherwise trimmed, at most `max` characters, newlines kept (\r\n as \n). */
export function note(raw: string | undefined, max: number): Parsed<string | null> {
  const v = (raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (v === "") return null;
  return v.length <= max && !CONTROL_EXCEPT_LINES.test(v) ? v : INVALID;
}

/** The features list: one per line, blank lines dropped, at most PLAN_MAX_FEATURES lines of PLAN_FEATURE_MAX_CHARS each. */
export function features(raw: string | undefined): Parsed<string[]> {
  const lines = (raw ?? "")
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length > PLAN_MAX_FEATURES) return INVALID;
  return lines.every((l) => l.length <= PLAN_FEATURE_MAX_CHARS && !CONTROL.test(l)) ? lines : INVALID;
}

const WHOLE = new RegExp(`^\\d{1,${PRICE_MAX_DIGITS}}$`);

/** Whole rupees excluding GST. Blank is null (no price) when `optional`, else refused. */
export function rupees(raw: string | undefined, optional: boolean): Parsed<number | null> {
  const v = (raw ?? "").trim();
  if (v === "") return optional ? null : INVALID;
  return WHOLE.test(v) ? Number(v) : INVALID;
}

/** A whole number from `min` to `max`. */
export function wholeIn(raw: string | undefined, min: number, max: number): Parsed<number> {
  const v = (raw ?? "").trim();
  if (!/^\d{1,9}$/.test(v)) return INVALID;
  const n = Number(v);
  return n >= min && n <= max ? n : INVALID;
}

const RATE = /^\d{1,10}(\.\d{1,4})?$/;

/** A unit cost in rupees, up to 4 decimals. */
export function rate(raw: string | undefined): Parsed<number> {
  const v = (raw ?? "").trim();
  return RATE.test(v) ? Number(v) : INVALID;
}

/** A real day YYYY-MM-DD in the years 2000 to 2099. */
export function day(raw: string | undefined): Parsed<string> {
  const v = (raw ?? "").trim();
  return isRealDay(v) && v >= "2000-01-01" && v <= "2099-12-31" ? v : INVALID;
}

export function oneOf<T extends string>(raw: string | undefined, values: readonly T[]): Parsed<T> {
  return raw !== undefined && (values as readonly string[]).includes(raw) ? (raw as T) : INVALID;
}

export const CHARGE_KIND_VALUES: readonly ChargeKind[] = ["one_time", "monthly", "per_event"];
export const SHARING_VALUES: readonly CostSharing[] = ["even", "usage"];
export const unitCostKey = (raw: string | undefined): Parsed<UnitCostKey> => oneOf(raw, UNIT_COST_KEYS);

const LIMIT_VALUE = new RegExp(`^\\d{1,${LIMIT_MAX_DIGITS}}$`);

/** The form names of one limit key's value and mode. */
export const limitFieldNames = (key: LimitKey): { value: string; mode: string } => ({ value: `limit_${key}_value`, mode: `limit_${key}_mode` });

/**
 * The limits of the Limits tab's draft form: for each key, a value (a whole number of 0 or more) and a mode (hard or soft).
 * A key whose value is left blank is not sent to the store, so it keeps what it has (a limit is never removed; a key with no
 * limit stays unlimited). A value with no valid mode, a mode with no value that is not blank, or any other value is refused.
 */
export function limits(form: FormFields): Parsed<PlanLimits> {
  const out: PlanLimits = {};
  for (const key of LIMIT_KEYS) {
    const names = limitFieldNames(key);
    const rawValue = (form[names.value] ?? "").trim();
    if (rawValue === "") continue;
    if (!LIMIT_VALUE.test(rawValue)) return INVALID;
    const mode = form[names.mode];
    if (!isLimitMode(mode)) return INVALID;
    const limit: Limit = { value: Number(rawValue), mode };
    out[key] = limit;
  }
  return out;
}

/** Whether every parsed value is valid (narrows nothing; use it before reading the values). */
export const allValid = (...values: unknown[]): boolean => values.every((v) => v !== INVALID);
