// Badge QR reading (original task 47, AC-R3.6; CR-01 task 50.2, CR1-R44.2). Pure: no I/O, no clock, no Node built-ins, because
// Expo Mode (components/expo-capture.tsx) runs it on the phone and the capture sync (src/modules/capture/index.ts) runs it again
// on the server, so the server never trusts the phone's parsing.
//
// A badge QR holds a contact card (vCard 2.1, 3.0 or 4.0, or MECARD), a link, or plain text. parseBadgeQr says which. Only a
// contact card gives fields; a link or text means the photo is read instead.
//
// vCard (RFC 2426, RFC 6350 and the vCard 2.1 specification): line endings of any kind; folded lines (a line starting with a
// space or tab continues the one before); quoted-printable soft line breaks (a line ending in "=" under ENCODING=QUOTED-PRINTABLE);
// grouped names ("item1.TEL"); parameters with quoted values; vCard 2.1 bare types ("TEL;WORK;VOICE"); CHARSET with
// QUOTED-PRINTABLE or BASE64 values; the escapes \\ \, \; \n; structured N, ORG and ADR split on unescaped semicolons; tel: and
// mailto: URIs; a preferred value (TYPE=pref, PREF=1, 2.1 PREF) first. Read: FN, N, ORG, TITLE (ROLE when no TITLE), TEL,
// EMAIL, URL and ADR. The first card in the code is read; anything after its END:VCARD is ignored.
// MECARD (the DoCoMo format): "MECARD:" then KEY:value fields ended by unescaped semicolons, escapes \; \: \, \\. Read: N
// ("Family,Given"), ORG, TITLE, TEL, EMAIL, URL, ADR and NOTE.
// Every value is trimmed, its white space collapsed and cut to MAX_BADGE_VALUE characters, at most MAX_BADGE_LIST phones and
// emails are kept, and an email must hold one "@". Malformed input never throws: what cannot be read is skipped, and a card
// with no name, organisation, phone or email is not a contact (the same rule as a photographed card, src/modules/cards).
import type { CardField, ExtractedCard } from "./index.ts";

/** The most characters a QR code can hold (version 40, alphanumeric mode). Longer text is not a badge QR. */
export const MAX_BADGE_TEXT = 4296;
/** Each field is cut to this many characters, the card review's own limit (MAX_FIELD_CHARS in src/views/card-review.ts). */
export const MAX_BADGE_VALUE = 300;
/** At most this many phones and this many emails are kept from one badge. */
export const MAX_BADGE_LIST = 5;

export interface BadgeContact {
  format: "vcard" | "mecard";
  name: string | null;
  title: string | null;
  organisation: string | null;
  phones: string[];
  emails: string[];
  website: string | null;
  address: string | null;
  /** MECARD NOTE (or vCard NOTE): kept as other text on the card, never as the staff member's note. */
  note: string | null;
}

export type BadgeReading =
  | { kind: "contact"; contact: BadgeContact }
  | { kind: "url"; url: string }
  | { kind: "text" }
  | { kind: "empty" };

/** Plain words for each outcome that is not a contact, shown in Expo Mode when the photo is read instead. */
export const BADGE_FALLBACK_WORDS = {
  url: "This QR has no contact card, so the photo is read instead.",
  text: "This QR has no contact card, so the photo is read instead.",
  empty: "This QR has no contact card, so the photo is read instead.",
  none: "No QR code was found in this photo, so the photo is read instead.",
} as const;

const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_BADGE_VALUE).trim();
const orNull = (s: string): string | null => (s === "" ? null : s);
/** Control characters other than tab and line breaks: dropped from the code's text before it is read. */
const stripControls = (s: string): string => s.replace(/^\uFEFF/, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");

// ---------- vCard ----------

interface ContentLine {
  name: string;
  params: Map<string, string[]>;
  /** Bare vCard 2.1 parameters ("WORK", "PREF", "QUOTED-PRINTABLE"), upper case. */
  bare: Set<string>;
  value: string;
}

/** Splits on `sep` outside double quotes. */
function splitOutsideQuotes(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (ch === sep && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** The index of the first ":" outside double quotes, or -1. */
function valueColon(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ":" && !quoted) return i;
  }
  return -1;
}

function parseContentLine(line: string): ContentLine | null {
  const colon = valueColon(line);
  if (colon <= 0) return null;
  const [head = "", ...rawParams] = splitOutsideQuotes(line.slice(0, colon), ";");
  // "item1.TEL" -> "TEL": the group only ties lines together, which this reader does not need.
  const name = head.slice(head.lastIndexOf(".") + 1).trim().toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(name)) return null;
  const params = new Map<string, string[]>();
  const bare = new Set<string>();
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq < 0) {
      if (p.trim() !== "") bare.add(p.trim().toUpperCase());
      continue;
    }
    const key = p.slice(0, eq).trim().toUpperCase();
    const values = splitOutsideQuotes(p.slice(eq + 1), ",").map((v) => v.trim().replace(/^"|"$/g, ""));
    params.set(key, [...(params.get(key) ?? []), ...values]);
  }
  return { name, params, bare, value: line.slice(colon + 1) };
}

const encodingOf = (l: ContentLine): string => (l.params.get("ENCODING")?.[0] ?? [...l.bare].find((b) => b === "QUOTED-PRINTABLE" || b === "BASE64" || b === "B") ?? "").toUpperCase();

/** Joins folded lines (RFC 6350 3.2) and quoted-printable soft breaks (vCard 2.1), one logical line per entry. */
function unfold(text: string): string[] {
  const physical = text.replace(/\r\n|\r/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of physical) {
    const prev = out.length - 1;
    if (prev >= 0 && (line.startsWith(" ") || line.startsWith("\t"))) {
      out[prev] += line.slice(1);
      continue;
    }
    // A quoted-printable value that ends in "=" goes on in the next line, which is not indented in vCard 2.1.
    if (prev >= 0 && /QUOTED-PRINTABLE/i.test(out[prev].slice(0, Math.max(0, valueColon(out[prev])))) && out[prev].endsWith("=")) {
      out[prev] = out[prev].slice(0, -1) + line;
      continue;
    }
    out.push(line);
  }
  return out;
}

function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? "utf-8").trim().toLowerCase();
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    // An unknown or unsupported charset label: read the bytes as UTF-8 and let bad sequences become U+FFFD.
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function quotedPrintable(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "=" && /^[0-9A-Fa-f]{2}$/.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      for (const b of new TextEncoder().encode(ch)) bytes.push(b);
    }
  }
  return new Uint8Array(bytes);
}

function base64(value: string): Uint8Array | null {
  const s = value.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 === 1) return null;
  try {
    const bin = atob(s.padEnd(Math.ceil(s.length / 4) * 4, "="));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The value with its transfer encoding and charset applied, before vCard escapes are read. */
function decodedValue(l: ContentLine): string {
  const enc = encodingOf(l);
  const charset = l.params.get("CHARSET")?.[0];
  if (enc === "QUOTED-PRINTABLE") return decodeBytes(quotedPrintable(l.value), charset);
  if (enc === "BASE64" || enc === "B") {
    const b = base64(l.value);
    return b ? decodeBytes(b, charset) : "";
  }
  return l.value;
}

/** Splits a structured value on unescaped `sep`, keeping escapes for unescapeVcard. */
function splitUnescaped(value: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\" && i + 1 < value.length) {
      cur += ch + value[i + 1];
      i += 1;
    } else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function unescapeVcard(value: string): string {
  return value.replace(/\\([\\,;:nN])/g, (_, c: string) => (c === "n" || c === "N" ? " " : c));
}

const types = (l: ContentLine): Set<string> => new Set([...(l.params.get("TYPE") ?? []).map((t) => t.toUpperCase()), ...l.bare]);
const preferred = (l: ContentLine): boolean => types(l).has("PREF") || (l.params.get("PREF") ?? []).some((p) => p.trim() === "1");

const telValue = (v: string): string => v.replace(/^tel:/i, "").split(";")[0] ?? "";
const emailValue = (v: string): string => v.replace(/^mailto:/i, "").split("?")[0] ?? "";
const isEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+$/.test(v);

/** Adds a value to a list once, preferred values first, at most MAX_BADGE_LIST. */
function addTo(list: string[], value: string, pref: boolean): void {
  if (value === "" || list.some((x) => x.toLowerCase() === value.toLowerCase())) return;
  if (pref) list.unshift(value);
  else list.push(value);
  if (list.length > MAX_BADGE_LIST) list.length = MAX_BADGE_LIST;
}

const joinParts = (parts: string[], sep: string): string => parts.map((p) => clean(unescapeVcard(p))).filter((p) => p !== "").join(sep);

/** Reads the first vCard in the text, or null when the text holds none. */
export function parseVCard(text: string): BadgeContact | null {
  const lines = unfold(stripControls(text));
  const begin = lines.findIndex((l) => /^\s*BEGIN\s*:\s*VCARD\s*$/i.test(l));
  if (begin < 0) return null;
  let fn = "";
  let n = "";
  let title = "";
  let role = "";
  let organisation = "";
  let website = "";
  let address = "";
  let note = "";
  const phones: string[] = [];
  const emails: string[] = [];
  for (const raw of lines.slice(begin + 1)) {
    if (/^\s*END\s*:\s*VCARD\s*$/i.test(raw)) break;
    // A second BEGIN before the END is a nested card (vCard 2.1 AGENT); its lines are not this person's.
    if (/^\s*BEGIN\s*:\s*VCARD\s*$/i.test(raw)) break;
    const l = parseContentLine(raw);
    if (!l) continue;
    const value = decodedValue(l);
    switch (l.name) {
      case "FN":
        if (!fn) fn = clean(unescapeVcard(value));
        break;
      case "N": {
        if (n) break;
        // family; given; additional; prefixes; suffixes
        const [family = "", given = "", additional = "", prefix = "", suffix = ""] = splitUnescaped(value, ";").map((p) => joinParts(splitUnescaped(p, ","), " "));
        n = clean([prefix, given, additional, family, suffix].join(" "));
        break;
      }
      case "ORG":
        if (!organisation) organisation = clean(joinParts(splitUnescaped(value, ";"), ", "));
        break;
      case "TITLE":
        if (!title) title = clean(unescapeVcard(value));
        break;
      case "ROLE":
        if (!role) role = clean(unescapeVcard(value));
        break;
      case "TEL":
        addTo(phones, clean(telValue(unescapeVcard(value))), preferred(l));
        break;
      case "EMAIL": {
        const e = clean(emailValue(unescapeVcard(value)));
        if (isEmail(e)) addTo(emails, e, preferred(l));
        break;
      }
      case "URL":
        if (!website) website = clean(unescapeVcard(value));
        break;
      case "ADR":
        if (!address) address = clean(joinParts(splitUnescaped(value, ";"), ", "));
        break;
      case "NOTE":
        if (!note) note = clean(unescapeVcard(value));
        break;
      default:
        break;
    }
  }
  return {
    format: "vcard",
    name: orNull(fn || n),
    title: orNull(title || role),
    organisation: orNull(organisation),
    phones,
    emails,
    website: orNull(website),
    address: orNull(address),
    note: orNull(note),
  };
}

// ---------- MECARD ----------

/** Splits MECARD fields on unescaped ";" and unescapes each, so "\;" stays inside its value. */
function mecardFields(body: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\" && i + 1 < body.length) {
      cur += body[i + 1];
      i += 1;
    } else if (ch === ";") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim() !== "") out.push(cur);
  return out;
}

/** Splits the raw (still escaped) field into key and value at the first unescaped ":". */
function mecardSplit(body: string): { key: string; value: string }[] {
  const fields: { key: string; value: string }[] = [];
  let i = 0;
  while (i < body.length) {
    // Read the key up to ":".
    const colon = body.indexOf(":", i);
    if (colon < 0) break;
    // Empty fields (";;") and stray text before the key are skipped: the key is what follows the last ";".
    const key = (body.slice(i, colon).split(";").pop() ?? "").trim().toUpperCase();
    // Read the value up to the next unescaped ";".
    let j = colon + 1;
    let raw = "";
    while (j < body.length) {
      const ch = body[j];
      if (ch === "\\" && j + 1 < body.length) {
        raw += ch + body[j + 1];
        j += 2;
        continue;
      }
      if (ch === ";") break;
      raw += ch;
      j += 1;
    }
    fields.push({ key, value: raw });
    i = j + 1;
  }
  return fields;
}

const unescapeMecard = (v: string): string => v.replace(/\\(.)/g, "$1");

/** Reads a MECARD, or null when the text is not one. */
export function parseMecard(text: string): BadgeContact | null {
  const t = stripControls(text).trim();
  if (!/^MECARD:/i.test(t)) return null;
  let name = "";
  let organisation = "";
  let title = "";
  let website = "";
  let address = "";
  let note = "";
  const phones: string[] = [];
  const emails: string[] = [];
  for (const { key, value } of mecardSplit(t.slice("MECARD:".length))) {
    switch (key) {
      case "N": {
        if (name) break;
        // "Family,Given": the unescaped comma separates the two parts.
        const parts = mecardFields(value.replace(/(?<!\\),/g, ";"));
        const [family = "", given = ""] = parts.map((p) => clean(p));
        name = clean(given && family ? `${given} ${family}` : given || family);
        break;
      }
      case "ORG":
        if (!organisation) organisation = clean(unescapeMecard(value));
        break;
      case "TITLE":
        if (!title) title = clean(unescapeMecard(value));
        break;
      case "TEL":
        addTo(phones, clean(unescapeMecard(value)), false);
        break;
      case "EMAIL": {
        const e = clean(unescapeMecard(value));
        if (isEmail(e)) addTo(emails, e, false);
        break;
      }
      case "URL":
        if (!website) website = clean(unescapeMecard(value));
        break;
      case "ADR":
        if (!address) address = clean(unescapeMecard(value).replace(/,/g, ", "));
        break;
      case "NOTE":
        if (!note) note = clean(unescapeMecard(value));
        break;
      default:
        break;
    }
  }
  return { format: "mecard", name: orNull(name), title: orNull(title), organisation: orNull(organisation), phones, emails, website: orNull(website), address: orNull(address), note: orNull(note) };
}

// ---------- the whole code ----------

/** A contact counts when it names a person or an organisation, or gives a phone or an email. */
export const isContact = (c: BadgeContact): boolean => c.name !== null || c.organisation !== null || c.phones.length > 0 || c.emails.length > 0;

const URL_ONLY = /^(?:https?:\/\/|www\.)\S+$/i;

/** Says what a badge QR code holds. Never throws. */
export function parseBadgeQr(text: unknown): BadgeReading {
  if (typeof text !== "string") return { kind: "empty" };
  const t = text.slice(0, MAX_BADGE_TEXT + 1);
  if (t.trim() === "") return { kind: "empty" };
  if (text.length > MAX_BADGE_TEXT) return { kind: "text" };
  const card = parseVCard(t) ?? parseMecard(t);
  if (card && isContact(card)) return { kind: "contact", contact: card };
  if (card) return { kind: "text" };
  const trimmed = t.trim();
  if (URL_ONLY.test(trimmed)) return { kind: "url", url: trimmed.slice(0, MAX_BADGE_VALUE) };
  return { kind: "text" };
}

/** Where a badge field "sits": the whole drawn card, as the card review draws a badge capture without a photo. */
const WHOLE = { x: 0, y: 0, width: 1, height: 1 } as const;

/**
 * The badge's fields as an extracted card (src/modules/cards), so the card review, the Stitch_Board and the person writer read
 * a badge capture as they read a photographed card. Each field is certain (confidence 1): it was read from the code, not
 * guessed from an image. The note, if any, is other text on the card.
 */
export function badgeCard(cardId: string, c: BadgeContact): ExtractedCard {
  const field = (key: string, value: string): CardField => ({ value, confidence: 1, regionId: `qr:${key}`, box: { ...WHOLE } });
  const one = (key: string, value: string | null): CardField | null => (value === null ? null : field(key, value));
  return {
    cardId,
    name: one("name", c.name),
    title: one("title", c.title),
    organisation: one("organisation", c.organisation),
    phones: c.phones.map((p, i) => field(`phone${i}`, p)),
    emails: c.emails.map((e, i) => field(`email${i}`, e)),
    website: one("website", c.website),
    address: one("address", c.address),
    other: c.note === null ? [] : [{ text: c.note, regionId: "qr:note", box: { ...WHOLE } }],
  };
}

/** Checks a stored or posted contact's shape (the badge column, migration 0033). Returns it cleaned, or null. */
export function asBadgeContact(v: unknown): BadgeContact | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const s = (k: string): string | null => (typeof o[k] === "string" ? orNull(clean(o[k] as string)) : null);
  const list = (k: string): string[] => (Array.isArray(o[k]) ? (o[k] as unknown[]).filter((x): x is string => typeof x === "string").map(clean).filter((x) => x !== "").slice(0, MAX_BADGE_LIST) : []);
  const c: BadgeContact = {
    format: o.format === "mecard" ? "mecard" : "vcard",
    name: s("name"),
    title: s("title"),
    organisation: s("organisation"),
    phones: list("phones"),
    emails: list("emails").filter(isEmail),
    website: s("website"),
    address: s("address"),
    note: s("note"),
  };
  return isContact(c) ? c : null;
}
