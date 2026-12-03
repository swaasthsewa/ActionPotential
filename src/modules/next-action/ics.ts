// A small RFC 5545 (iCalendar) writer for reminder calendar files (CR-02 W2-D3; CR2-R21.2; design "Reminders"). Pure: no I/O.
// Every line ends in CRLF; a content line longer than 75 octets is folded (CRLF and one space) on a UTF-8 character boundary,
// so a multi-byte character is never split; TEXT values escape backslash, semicolon, comma and line breaks (section 3.3.11)
// and drop other control characters. Events are all-day: DTSTART;VALUE=DATE and DTEND;VALUE=DATE (the next day, exclusive).
// The caller decides what goes in the summary and description (src/modules/next-action/calendar.ts: first names and notes
// only, never a phone or an email). tests/unit/reminders-ics.test.ts parses the output back.

export const ICS_LINE_OCTETS = 75;
export const ICS_PRODID = "-//ActionPotential//Reminders//EN";

export interface IcsEvent {
  /** Globally unique and stable for the same reminder: `<reminder id>@<host>`. */
  uid: string;
  /** When the file was made (DTSTAMP, written in UTC). */
  dtstamp: Date;
  /** The all-day date, YYYY-MM-DD. */
  date: string;
  summary: string;
  description?: string | null;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;
const p2 = (n: number): string => String(n).padStart(2, "0");

/** TEXT escaping (RFC 5545 3.3.11): `\` `;` `,` escaped, CRLF, CR and LF as `\n`, other control characters removed. */
export function escapeText(value: string): string {
  return value
    .replace(/\r\n|\r|\n/g, "\n")
    // Control characters are not allowed in TEXT; HTAB is kept.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/**
 * Folds one content line (without its CRLF) into physical lines of at most 75 octets each, the continuation lines starting
 * with one space (which counts toward their 75). Splits only between code points, so UTF-8 stays valid on every line.
 */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = "";
  let octets = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, "utf8");
    if (octets + size > ICS_LINE_OCTETS) {
      out.push(current);
      current = " ";
      octets = 1;
    }
    current += ch;
    octets += size;
  }
  out.push(current);
  return out.join("\r\n");
}

/** A YYYY-MM-DD day as an iCalendar DATE (YYYYMMDD). Throws on anything else. */
export function icsDate(day: string): string {
  const m = DAY.exec(day);
  if (!m) throw new RangeError("not a calendar day");
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (t.toISOString().slice(0, 10) !== day) throw new RangeError("not a calendar day");
  return `${m[1]}${m[2]}${m[3]}`;
}

/** The day after a YYYY-MM-DD day, as an iCalendar DATE (the exclusive DTEND of an all-day event). */
export function icsNextDate(day: string): string {
  icsDate(day);
  const t = new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS);
  return `${t.getUTCFullYear()}${p2(t.getUTCMonth() + 1)}${p2(t.getUTCDate())}`;
}

/** A UTC DATE-TIME (YYYYMMDDTHHMMSSZ). */
export function icsUtc(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new RangeError("not a time");
  return `${at.getUTCFullYear()}${p2(at.getUTCMonth() + 1)}${p2(at.getUTCDate())}T${p2(at.getUTCHours())}${p2(at.getUTCMinutes())}${p2(at.getUTCSeconds())}Z`;
}

/** A UID safe for a content line: only characters that need no escaping, at most 255 of them. */
function cleanUid(uid: string): string {
  const clean = uid.replace(/[^A-Za-z0-9@._-]/g, "");
  if (clean === "") throw new RangeError("empty uid");
  return clean.slice(0, 255);
}

/** A whole VCALENDAR with one VEVENT per event, CRLF line endings and folded lines. `name` sets X-WR-CALNAME. */
export function writeCalendar(events: readonly IcsEvent[], opts: { name?: string } = {}): string {
  const lines: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:${ICS_PRODID}`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  if (opts.name) lines.push(`X-WR-CALNAME:${escapeText(opts.name)}`);
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${cleanUid(e.uid)}`,
      `DTSTAMP:${icsUtc(e.dtstamp)}`,
      `DTSTART;VALUE=DATE:${icsDate(e.date)}`,
      `DTEND;VALUE=DATE:${icsNextDate(e.date)}`,
      `SUMMARY:${escapeText(e.summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
