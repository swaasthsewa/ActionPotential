// A deal's value in rupees, as typed (CR-02 W2-C4 quote, W2-C5 "Edit deal value"; CR2-R20.1, CR2-R20.4). Pure.
// People type "4,85,000", "485000", "₹ 4,85,000" or "1250.50"; it is stored in paise (opportunities.value_minor). Commas are
// read anywhere (Indian or international grouping), at most two decimal places, and nothing but digits otherwise: "5 lakh"
// or "50k" is refused with a reason rather than guessed.
import { groupIndian } from "../../views/money.ts";

/** The largest value taken: ₹100 crore, in paise. */
export const DEAL_VALUE_MAX_MINOR = 1_000_000_000 * 100;
/** The longest text read. */
export const DEAL_VALUE_MAX_CHARS = 24;

export type RupeeParse = { ok: true; minor: number | null } | { ok: false; code: "not_a_number" | "too_large" };

/** Paise for the typed rupees; null for an empty field (no value). */
export function parseRupees(raw: string | null | undefined): RupeeParse {
  const t = (raw ?? "").replace(/[\s\u00a0]/g, "").replace(/^(₹|rs\.?|inr)/i, "");
  if (t === "") return { ok: true, minor: null };
  if (t.length > DEAL_VALUE_MAX_CHARS || !/^\d[\d,]*(\.\d{1,2})?$/.test(t)) return { ok: false, code: "not_a_number" };
  const [whole = "", frac = ""] = t.replace(/,/g, "").split(".");
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(minor)) return { ok: false, code: "too_large" };
  if (minor > DEAL_VALUE_MAX_MINOR) return { ok: false, code: "too_large" };
  return { ok: true, minor };
}

/** Paise as the field shows them: "4,85,000" or "1,250.50" (no ₹, which sits beside the field). Empty for null. */
export function rupeeFieldText(minor: number | null): string {
  if (minor === null || !Number.isSafeInteger(minor) || minor < 0) return "";
  const paise = minor % 100;
  return `${groupIndian(String(Math.floor(minor / 100)))}${paise === 0 ? "" : `.${String(paise).padStart(2, "0")}`}`;
}

/** The typed text regrouped the Indian way as the user leaves the field; text that does not read as rupees is left alone. */
export function regroupRupees(raw: string): string {
  const p = parseRupees(raw);
  return p.ok && p.minor !== null ? rupeeFieldText(p.minor) : raw;
}
