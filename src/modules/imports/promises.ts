// Promise due dates by simple rules (task 19.3, AC-R5.8). Pure, no Clock: the caller passes the day the promise was made and
// compares the result with today's date from the Clock. Exports carry local times, so every date here is a local calendar
// date (YYYY-MM-DD) and the maths runs on UTC dates only to count days.
//
// Rules, first match wins: an ISO date; a day-first date with slashes (15/03, 15/03/2024); a day and month name (15 March,
// March 15th, optional year); then words that need the day it was said: "day after tomorrow" / "parson", "today" / "aaj" /
// "tonight" / "eod", "tomorrow" / "kal", "next week" / "agle hafte", "in 3 days" / "3 din", "end of the month" / "month end",
// and weekday names in English or Hindi ("by Friday", "shukravar tak"), read as the next such day on or after the day it was
// said ("next Friday": strictly after). A date without a year takes the year it was said in, or the next year when that
// date had already passed.

const DAY_MS = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAYS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  ravivar: 0, somvar: 1, mangalvar: 2, budhvar: 3, guruvar: 4, shukravar: 5, shanivar: 6,
};

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayMs = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** A real calendar date, or null (31/02 is not one). */
function valid(y: number, m: number, d: number): string | null {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2999)) return null;
  const ms = Date.UTC(y, m - 1, d);
  const s = ymd(ms);
  return s === `${pad(y, 4)}-${pad(m)}-${pad(d)}` ? s : null;
}

/** With no year: the year it was said, or the next one when the date was already behind. */
function withYear(m: number, d: number, year: string | undefined, saidOn: string | null): string | null {
  if (year) {
    const y = Number(year.length === 2 ? `20${year}` : year);
    return valid(y, m, d);
  }
  if (!saidOn) return null;
  const y = Number(saidOn.slice(0, 4));
  const same = valid(y, m, d);
  if (same && same >= saidOn) return same;
  return valid(y + 1, m, d);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The due date (YYYY-MM-DD) of a promise, or null when no rule finds one. `saidOn` is the local date it was made. */
export function promiseDue(text: string, saidOn: string | null): string | null {
  const t = text.toLowerCase();
  const said = saidOn && ISO_DAY.test(saidOn) ? saidOn : null;
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/.exec(t);
  if (m) return withYear(Number(m[2]), Number(m[1]), m[3], said);
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b(?:,?\\s+(\\d{4}))?`).exec(t);
  if (m) return withYear(MONTHS.indexOf(m[2].slice(0, 3)) + 1, Number(m[1]), m[3], said);
  m = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`).exec(t);
  if (m) return withYear(MONTHS.indexOf(m[1].slice(0, 3)) + 1, Number(m[2]), m[3], said);
  if (!said) return null;
  const base = dayMs(said);
  const plus = (n: number): string => ymd(base + n * DAY_MS);
  if (/\bday after tomorrow\b|\bparson\b/.test(t)) return plus(2);
  if (/\btoday\b|\baaj\b|\btonight\b|\beod\b|\bend of (?:the )?day\b/.test(t)) return plus(0);
  if (/\btomorrow\b|\bkal\b/.test(t)) return plus(1);
  if (/\bnext week\b|\bagle hafte\b/.test(t)) return plus(7);
  m = /\bin (\d{1,2}) days?\b|\b(\d{1,2}) din\b/.exec(t);
  if (m) return plus(Number(m[1] ?? m[2]));
  if (/\bend of (?:the )?month\b|\bmonth end\b|\bmonth-end\b/.test(t)) {
    const d = new Date(base);
    return ymd(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  }
  const names = Object.keys(WEEKDAYS).join("|");
  m = new RegExp(`\\b(next\\s+)?(${names})\\b`).exec(t);
  if (m) {
    const want = WEEKDAYS[m[2]];
    const today = new Date(base).getUTCDay();
    let ahead = (want - today + 7) % 7;
    if (m[1] && ahead === 0) ahead = 7;
    return plus(ahead);
  }
  return null;
}

/** Overdue when the due date is before today's local date from the Clock. */
export function isOverdue(due: string | null, today: string): boolean {
  return due !== null && due < today;
}

/** Today's calendar date in a time zone, for comparing with due dates. Falls back to UTC for an unknown zone. */
export function localDay(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}
