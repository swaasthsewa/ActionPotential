// Money in Indian rupees for the pages and the weekly brief (CR1-R29.2, CR1-R29.3, OD-U). Pure.
// Indian digit grouping: the last three digits, then pairs (₹4,85,000; ₹1,23,45,678). Written by hand rather than with
// Intl.NumberFormat("en-IN"), so the server and every browser give the same text whatever ICU data they carry.

/** Groups the digits of a non-negative integer string the Indian way. */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const pairs = head.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${pairs},${digits.slice(-3)}`;
}

/**
 * Formats an amount held in paise (minor units, as `opportunities.value_minor` stores it) as rupees: "₹4,85,000", or
 * "₹1,250.50" when there are paise. A value that is not a safe integer is refused rather than shown wrong.
 */
export function formatInr(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new RangeError("amount must be a whole number of paise");
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const rupees = groupIndian(String(Math.floor(abs / 100)));
  const paise = abs % 100;
  return `${sign}₹${rupees}${paise === 0 ? "" : `.${String(paise).padStart(2, "0")}`}`;
}

// A rupee amount as written in a source: a currency mark (₹, Rs, Rs., INR) or a lakh or crore unit is required, so a plain
// count ("200 kits") or another currency ("USD 500") is never read as rupees.
const AMOUNT = /(₹|\bRs\.?|\bINR)?\s?(\d[\d,]*(?:\.\d+)?)(?:\s?(lakhs?|lacs?|crores?|cr|k)\b)?/gi;
const UNIT: Record<string, number> = { lakh: 100_000, lakhs: 100_000, lac: 100_000, lacs: 100_000, crore: 10_000_000, crores: 10_000_000, cr: 10_000_000, k: 1_000 };
const OTHER_CURRENCY_BEFORE = /(?:\bUSD|\bEUR|\bGBP|[$€£])\s?$/i;

/** The rupee amounts written in a text, in paise, in order. "Rs 2,00,000", "₹1.45 lakh" and "INR 50k" all read. */
export function rupeeAmountsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const mark = m[1];
    const unit = m[3]?.toLowerCase();
    if (!mark && !(unit && unit !== "k")) continue;
    if (!mark && OTHER_CURRENCY_BEFORE.test(text.slice(0, m.index))) continue;
    const n = Number((m[2] ?? "").replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    const paise = Math.round(n * (unit ? (UNIT[unit] ?? 1) : 1) * 100);
    if (Number.isSafeInteger(paise)) out.push(paise);
  }
  return out;
}
