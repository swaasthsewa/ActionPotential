// Local export times to UTC instants (CR2-R14.1, W1-G1). WhatsApp exports carry the phone's wall-clock time and no zone, so a
// chat is read in the Workspace's time zone (workspaces.timezone, default Asia/Kolkata). Pure: Intl only, no clock, no package.
// The window text keeps the time as written ("[2024-03-25 23:45]"), so the reader and the AI see the chat's own times; only
// the stored instants (source_items.occurred_at, interactions.occurred_at) are UTC.

export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The zone when Intl knows it, else the default. */
export function knownTimeZone(timeZone: string | null | undefined): string {
  if (typeof timeZone !== "string" || timeZone.trim() === "") return DEFAULT_TIME_ZONE;
  try {
    formatterFor(timeZone.trim());
    return timeZone.trim();
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The zone's offset from UTC at one instant, in milliseconds (IST: +19 800 000). */
function offsetAt(utcMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(timeZone).formatToParts(utcMs)) if (p.type !== "literal") parts[p.type] = Number(p.value);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/;

/**
 * The UTC instant (ISO, with milliseconds) of a wall-clock time "YYYY-MM-DDTHH:MM[:SS]" in `timeZone`, or null when the text is
 * not one. A time that a daylight-saving change skips or repeats takes the offset in force just before the change.
 */
export function zonedToUtc(wall: string | null | undefined, timeZone: string = DEFAULT_TIME_ZONE): string | null {
  const m = wall ? WALL.exec(wall) : null;
  if (!m) return null;
  const zone = knownTimeZone(timeZone);
  const asUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0);
  if (Number.isNaN(asUtc)) return null;
  // Two passes settle the offset next to a daylight-saving change; zones without one (IST) settle in the first.
  const first = offsetAt(asUtc, zone);
  let utc = asUtc - first;
  const second = offsetAt(utc, zone);
  if (second !== first) utc = asUtc - second;
  return new Date(utc).toISOString();
}

/** The wall-clock date-time "YYYY-MM-DDTHH:MM" of a UTC instant in `timeZone`, for showing a stored time. */
export function utcToWall(iso: string, timeZone: string = DEFAULT_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const p: Record<string, string> = {};
  for (const x of formatterFor(knownTimeZone(timeZone)).formatToParts(ms)) if (x.type !== "literal") p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour === "24" ? "00" : p.hour}:${p.minute}`;
}
