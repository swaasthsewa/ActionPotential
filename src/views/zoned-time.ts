// Dates and times in the workspace's own time zone (workspaces.timezone), for the /admin tabs (CR-01 tasks 52.3 and 52.4). Pure.
// An unknown zone name falls back to UTC and says so, so a bad setting never breaks a page.

/** The zone to format in: the given IANA name when Intl knows it, else "UTC". */
export function safeTimeZone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

const valid = (iso: string): Date | null => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** "3 Dec 2026, 14:05" in the zone, 24-hour clock. An unreadable value gives "Unknown time". */
export function zonedDateTime(iso: string, tz: string): string {
  const d = valid(iso);
  if (!d) return "Unknown time";
  return new Intl.DateTimeFormat("en-GB", { timeZone: safeTimeZone(tz), day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

/** "3 Dec 2026" in the zone. An unreadable value gives "Unknown date". */
export function zonedDate(iso: string, tz: string): string {
  const d = valid(iso);
  if (!d) return "Unknown date";
  return new Intl.DateTimeFormat("en-GB", { timeZone: safeTimeZone(tz), day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** The machine-readable value for a <time dateTime=...> attribute: the ISO instant, or null when unreadable. */
export function isoOrNull(iso: string): string | null {
  return valid(iso)?.toISOString() ?? null;
}
