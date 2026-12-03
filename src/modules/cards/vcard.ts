// vCard writer (CR-02 W2-E7; CR2-R23.1, design "Handshake QR"): the contact card a visitor saves from the booth form. Pure: no
// I/O, no clock, no Node built-ins. The reader of badge QR codes is ./badge-qr.ts; the tests read this writer's output back
// with it.
//
// The card is written as vCard 3.0 (RFC 2426), because the phones' own contact apps import 3.0 and many Android contact apps
// do not import 4.0. The text rules are those of RFC 6350, which 3.0 shares:
//   * section 3.4 escaping: a backslash, comma or semicolon in a text value is escaped with a backslash, and a line break is
//     written as \n (a carriage return is dropped). ORG's components are escaped one by one and joined with ";";
//   * section 3.2 folding: no line is longer than 75 octets without its CRLF; a longer line goes on in the next line after one
//     space. A UTF-8 character and a backslash escape are never split across two lines;
//   * every line ends in CRLF, including the last.
// Other control characters are dropped and every value is cut to MAX_VCARD_VALUE characters, so outside text cannot add lines
// or properties.

/** Each value is cut to this many characters (the card review's own limit, as for a badge). */
export const MAX_VCARD_VALUE = 300;
/** RFC 6350 section 3.2: a line SHOULD NOT be longer than 75 octets, not counting the line break. */
export const FOLD_OCTETS = 75;
const CRLF = "\r\n";

export interface VCardInput {
  /** FN: the name shown for the card. Required. */
  formattedName: string;
  /** ORG: the organisation's name. */
  organisation?: string | null;
  /** TEL values, for example E.164 numbers. */
  phones?: readonly string[];
  emails?: readonly string[];
  url?: string | null;
  note?: string | null;
  /** A card for a business, not a person: Apple's contact app then shows it under the organisation's name. */
  company?: boolean;
}

/** Drops control characters other than the line break, turns CRLF and CR into a line break, trims and cuts the value. */
function cleanValue(v: string): string {
  return v
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, MAX_VCARD_VALUE)
    .trim();
}

/** RFC 6350 section 3.4: escapes a text value. */
export function escapeText(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;").replace(/\n/g, "\\n");
}

const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

/**
 * RFC 6350 section 3.2: folds one content line into lines of at most FOLD_OCTETS octets, each continuation starting with one
 * space (which counts toward its 75). Characters are whole code points and a backslash stays with the character it escapes.
 * Returns the lines joined with CRLF, without a final CRLF.
 */
export function foldLine(line: string): string {
  const units: string[] = [];
  const chars = Array.from(line);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? "";
    if (c === "\\" && i + 1 < chars.length) {
      units.push(c + (chars[i + 1] ?? ""));
      i++;
    } else units.push(c);
  }
  const out: string[] = [];
  let cur = "";
  let octets = 0;
  for (const u of units) {
    const n = utf8Length(u);
    const limit = out.length === 0 ? FOLD_OCTETS : FOLD_OCTETS - 1;
    if (octets + n > limit && cur !== "") {
      out.push(cur);
      cur = "";
      octets = 0;
    }
    cur += u;
    octets += n;
  }
  out.push(cur);
  return out.map((l, i) => (i === 0 ? l : ` ${l}`)).join(CRLF);
}

const value = (v: string | null | undefined): string | null => {
  if (typeof v !== "string") return null;
  const c = cleanValue(v);
  return c === "" ? null : c;
};

/** The card's text, CRLF line endings, ending in END:VCARD and a CRLF. */
export function buildVCard(i: VCardInput): string {
  const fn = value(i.formattedName);
  if (!fn) throw new Error("a vCard needs a name");
  const org = value(i.organisation);
  const lines: string[] = ["BEGIN:VCARD", "VERSION:3.0"];
  // N is required in 3.0. A business card has no person's name, so every part is empty.
  lines.push("N:;;;;");
  lines.push(`FN:${escapeText(fn)}`);
  if (org) lines.push(`ORG:${escapeText(org)}`);
  for (const p of i.phones ?? []) {
    const v = value(p);
    if (v) lines.push(`TEL;TYPE=WORK,VOICE:${escapeText(v)}`);
  }
  for (const e of i.emails ?? []) {
    const v = value(e);
    if (v) lines.push(`EMAIL;TYPE=INTERNET,WORK:${escapeText(v)}`);
  }
  const url = value(i.url);
  if (url) lines.push(`URL:${escapeText(url)}`);
  const note = value(i.note);
  if (note) lines.push(`NOTE:${escapeText(note)}`);
  if (i.company) lines.push("X-ABShowAs:COMPANY");
  lines.push("END:VCARD");
  return lines.map(foldLine).join(CRLF) + CRLF;
}

/** A file name for the card: letters, digits, spaces and hyphens of `name` only, then ".vcf" ("contact.vcf" when none is left). */
export function vcardFileName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 -]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return `${base === "" ? "contact" : base}.vcf`;
}
