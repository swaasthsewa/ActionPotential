// Guard shared by the draft purposes (AC-R10.6b, AC-R10.6c, AC-R7.4).
// Input sources for a draft are confirmed facts only (id `fact:<id>`), plus `thread:<id>` when a real thread exists.
import type { PurposeInput } from "./index.ts";
import { copyProblem } from "./copy-check.ts";

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * Source ids that frame a draft but are not evidence for a number (CR1-R36.4, CR1-R38.2): `context:` items (the stall reason
 * code and the user's own "why now" reason, which is user text) and `style:` items (the user's writing style). A number the
 * user types into the reason is therefore not grounded by that reason; it must come from a fact, a quote or a real thread.
 */
const NOT_NUMBER_EVIDENCE = /^(?:context|style):/;

/** True when a source may ground a number in a draft: every source except the framing ones above. */
export const isNumberEvidence = (s: { id?: string }): boolean => !NOT_NUMBER_EVIDENCE.test(s.id ?? "");

/** The sources that may ground a number, in order. The DraftService stores these with an AI-written draft. */
export function numberEvidence<S extends { id?: string; text: string }>(sources: readonly S[]): S[] {
  return sources.filter(isNumberEvidence);
}

/**
 * CR2-R9.3: the Indian digit blocks whose digits are read as ASCII digits: Devanagari, Bengali, Gurmukhi, Gujarati, Oriya,
 * Tamil, Telugu, Kannada and Malayalam. Each block's zero is 0x80 after the previous one (U+0966, U+09E6 … U+0D66).
 */
export const INDIAN_DIGIT_ZEROS: readonly number[] = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];
const INDIAN_DIGIT = /[\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]/g;

/** The text with every Indian digit replaced by its ASCII digit ("₹१५,०००" gives "₹15,000"). Other characters are kept. */
export function normaliseDigits(text: string): string {
  return text.replace(INDIAN_DIGIT, (c) => String(((c.codePointAt(0) ?? 0x0966) - 0x0966) % 0x80));
}

/**
 * The numbers written in a text, in order, after digit normalisation, without trailing commas or full stops ("Rs 2,00,000."
 * gives "2,00,000"; "१५००" gives "1500"). A number is a whole run of digits with the commas and full stops inside it.
 */
export function numbersIn(text: string): string[] {
  return (normaliseDigits(text).match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[.,]+$/, ""));
}

/**
 * The value a number is compared by: grouping commas dropped ("2,00,000" and "200000" are one number), and a decimal part of
 * zeros dropped ("15,000.00" is 15000). Anything with more than one full stop (a date or version such as "12.03.2026") is
 * compared as written.
 */
export function numberKey(n: string): string {
  const s = n.replace(/,/g, "");
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return s;
  const frac = (m[2] ?? "").replace(/0+$/, "");
  return frac === "" ? m[1] : `${m[1]}.${frac}`;
}

/** The business's own identifiers a draft may state without a source (CR2-R9.3, `ownIdentifiers` in src/ops/contracts.ts). */
export interface OwnNumbers {
  phones: readonly string[];
  emails: readonly string[];
  gstins: readonly string[];
  skus: readonly string[];
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The patterns of the own identifiers in a text. A phone matches by its last 10 digits, written with or without spaces or
 * hyphens between digits and with an optional country code (+91, 91) or trunk 0 in front; an email matches case-insensitively;
 * a GSTIN or SKU matches exactly, as a whole word. Digits right before or after a match stop it, so an own number never hides
 * part of a longer number.
 */
function ownPatterns(own: OwnNumbers): RegExp[] {
  const out: RegExp[] = [];
  for (const p of own.phones) {
    const digits = normaliseDigits(p).replace(/\D/g, "");
    if (digits.length < 10) continue;
    const last10 = digits.slice(-10);
    const cc = digits.slice(0, -10);
    const prefix = cc ? `(?:\\+?${cc}[\\s-]?|0)?` : "(?:0)?";
    out.push(new RegExp(`(?<![\\d+])${prefix}${last10.split("").join("[\\s-]?")}(?!\\d)`, "g"));
  }
  for (const e of own.emails) if (e.trim()) out.push(new RegExp(`(?<![\\w.+-])${escapeRe(e.trim())}(?![\\w-])`, "gi"));
  for (const c of [...own.gstins, ...own.skus]) if (c.trim()) out.push(new RegExp(`(?<![A-Za-z0-9])${escapeRe(c.trim())}(?![A-Za-z0-9])`, "g"));
  return out;
}

/** The text with every own identifier blanked out, so only the numbers outside them are checked against the sources. */
export function withoutOwnIdentifiers(text: string, own: OwnNumbers | undefined): string {
  let t = normaliseDigits(text);
  if (!own) return t;
  for (const re of ownPatterns(own)) t = t.replace(re, " ");
  return t;
}

/**
 * No invented facts: the numbers in `body` that occur in no evidence source as a whole number, in order (CR2-R9.3, CR2-P3).
 * Digits are normalised on both sides and numbers compare by value (numberKey), so "500" is not grounded by "15000" or by
 * "1,500", while "2,00,000" is grounded by "200000". Framing sources (`context:`, `style:`) never count. Numbers inside the
 * business's own identifiers (`own`) need no source. Shared by the guard below, the revival preflight's "every number is in a
 * source" check (CR1-R36.5), the DraftService's approve and edit, composeDraft and the Approval desk's live check (CR1-R38.2),
 * so none of them can disagree.
 */
export function numbersNotInSources(body: string, sources: readonly { id?: string; text: string }[], own?: OwnNumbers): string[] {
  const grounded = new Set(numberEvidence(sources).flatMap((s) => numbersIn(s.text)).map(numberKey));
  return numbersIn(withoutOwnIdentifiers(body, own)).filter((n) => !grounded.has(numberKey(n)));
}

export function draftGuard<O extends { body: string; evidence_refs: string[] }>(maxWords: number) {
  return (output: O, input: PurposeInput): string | null => {
    const body = output.body.trim();
    if (body.length === 0) return "draft body is empty";
    if (wordCount(body) > maxWords) return `draft is longer than ${maxWords} words`;
    const problem = copyProblem(body);
    if (problem) return `copy check: ${problem}`;
    if (output.evidence_refs.length === 0) return "draft cites no confirmed fact";
    const ids = new Set(input.sources.map((s) => s.id));
    for (const ref of output.evidence_refs) if (!ids.has(ref)) return `evidence ref ${ref} is not a confirmed fact given to the draft`;
    if (/^\s*re:/i.test(body) && !input.sources.some((s) => s.id.startsWith("thread:"))) return 'draft uses "Re:" without a thread';
    // No invented facts: every number in the body must occur in a source.
    const missing = numbersNotInSources(body, input.sources)[0];
    if (missing !== undefined) return `draft states "${missing}" which no confirmed fact contains`;
    return null;
  };
}
