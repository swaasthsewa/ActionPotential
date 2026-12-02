// Calendar days in plain words for the Approval Desk and Today (CR1-R32.4, CR1-R32.5). Pure.
// Month names are written out by hand rather than with Intl.DateTimeFormat, so the server and every browser give the same text
// whatever ICU data they carry (as src/views/money.ts does for rupees).
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** The local calendar date (YYYY-MM-DD) of an ISO time at a UTC offset in minutes, or null when the time cannot be read. */
export function localDay(iso: string | null, offsetMinutes: number): string | null {
  if (iso === null) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + offsetMinutes * 60_000).toISOString().slice(0, 10);
}

/** "2026-12-09" as "9 Dec 2026". Anything that is not a real YYYY-MM-DD date is returned as it is. */
export function dayLabel(ymd: string): string {
  const m = YMD.exec(ymd);
  if (!m) return ymd;
  const [, y, mo, d] = m;
  const month = MONTHS[Number(mo) - 1];
  const check = new Date(`${ymd}T00:00:00Z`);
  if (!month || Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== ymd) return ymd;
  return `${Number(d)} ${month} ${y}`;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. NaN when either is not a date. */
export function daysBetween(from: string, to: string): number {
  if (!YMD.test(from) || !YMD.test(to)) return Number.NaN;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}
