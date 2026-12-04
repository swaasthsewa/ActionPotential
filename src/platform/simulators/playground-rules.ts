// The showcase playground's rules (CR-01 task 37.5; CR1-R28.1 to CR1-R28.4, CR1-P6, OD-L = B, Addendum 15.14 D1 "Playground").
// Runs in the browser: components/showcase/playground.tsx bundles this file and extract-rules.ts, which has no imports, so a
// pasted snippet is read on the visitor's device, never sent and never stored. Fixed rules, no model, no network.
// From one snippet it finds:
//   - the person: a "- Name:", "Visitor:" or "Student:" field, else the first "From:" header, else the first chat author;
//   - the first amount (₹, Rs, INR, USD, $, L, lakh, crore), kept exactly as typed;
//   - the promise or next step: a promise the extract rules find ("I will share…", "kal tak bhej dunga"), else a deadline
//     ("by Friday", "Friday tak"), else a "share …" or "send …" request;
//   - the Consent_Gate outcome: withdrawn (a withdrawal or a clear no), minor (an age under 18, Class 9 to 12, a guardian),
//     or valid. A withdrawal wins over a minor cue. The user's own lines ("You:") never decide the gate.
// Every value is plain text taken from the snippet; the island renders it as React text nodes only (CR1-P6).
import { simulateExtract } from "./extract-rules.ts";

/** The playground reads at most this many characters, so a huge paste cannot stall the page. */
export const PLAYGROUND_MAX_CHARS = 5000;

export type PlaygroundGate = "valid" | "withdrawn" | "minor";

export interface PlaygroundResult {
  person: string | null;
  amount: string | null;
  promise: string | null;
  gate: PlaygroundGate;
  /** The words that decided a withdrawn or minor gate, as typed; null when the gate is valid. */
  cue: string | null;
  /** The gate outcome in one plain sentence. */
  outcome: string;
}

// ─── Lines ───

interface Line {
  /** The chat author, when the line is a chat message. */
  author: string | null;
  /** The message text, or the whole line when it is not a chat message. */
  body: string;
}

/** Android export: "12/03/2026, 10:41 - Meera Kapoor: text" (the seed's format), with an optional am/pm. */
const ANDROID_LINE = /^\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s?[APap]\.?\s?[Mm]\.?)?\s*[-–]\s*([^:\n]{1,60}?):\s(.*)$/;
/** iOS export and the Gateway's chat windows: "[12/03/2026, 10:41] Meera Kapoor: text". */
const BRACKET_LINE = /^\s*\[[^\]\n]{1,40}\]\s*([^:\n]{1,60}?):\s(.*)$/;
/** A plain "Meera: text" line. Header and form keys are not authors (HEADER_KEYS). */
const PLAIN_LINE = /^\s*([^:\n]{1,60}?):\s(.*)$/;
const HEADER_KEYS = new Set([
  "from", "to", "cc", "bcc", "date", "sent", "subject", "re", "fwd", "fw", "reply-to", "attachment", "attachments",
  "name", "visitor", "visitor name", "student", "student name", "age", "class", "std", "standard", "phone", "mobile",
  "email", "e-mail", "event", "school", "college", "company", "organisation", "organization", "guardian", "parent",
  "interest", "interested in", "course", "note", "notes", "city", "address", "website", "budget", "quote", "price",
  "amount", "rs", "inr", "time", "venue", "stall", "source",
]);
/** The user's own side of a chat. */
const SELF = new Set(["you", "me"]);
/** A name as people write it: letters (any script), marks, spaces, dots, apostrophes and hyphens; at most five words. */
const NAME_LIKE = /^\p{L}[\p{L}\p{M}.'’ -]{0,78}$/u;

const oneSpace = (s: string): string => s.replace(/\s+/g, " ").trim();

function asName(raw: string): string | null {
  const v = oneSpace(raw.replace(/["“”]/g, ""));
  if (!NAME_LIKE.test(v) || v.split(" ").length > 5) return null;
  return v;
}

/** Drops markup: whole script and style elements, then any other tag. What is left is the text a person would read. */
const withoutTags = (s: string): string => s.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^<>]*>/g, " ");

/** The name at the start of a field value: "Aarav Gupta (16, Class 11)" gives "Aarav Gupta". */
function leadingName(raw: string): string | null {
  const m = /^\s*(\p{L}[\p{L}\p{M}.'’ -]{0,78})/u.exec(withoutTags(raw).replace(/["“”]/g, ""));
  const v = m ? m[1].replace(/[\s.'’-]+$/u, "") : "";
  return v.length >= 2 ? asName(v) : null;
}

function readLine(text: string): Line {
  const m = ANDROID_LINE.exec(text) ?? BRACKET_LINE.exec(text);
  if (m) return { author: oneSpace(m[1]), body: m[2] };
  const p = PLAIN_LINE.exec(text);
  if (p && !HEADER_KEYS.has(oneSpace(p[1]).toLowerCase()) && asName(p[1])) return { author: oneSpace(p[1]), body: p[2] };
  return { author: null, body: text };
}

const isSelf = (l: Line): boolean => l.author !== null && SELF.has(l.author.toLowerCase());

// ─── Person ───

const FIELD = /^\s*(?:[-*•]\s*)?(?:visitor name|student name|name|visitor|student)(?:\s*:|\s+[-–])\s*(.+)$/i;
const FROM = /^\s*From:\s*(.+)$/i;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** A "From:" header's display name, without the <address>; just the address when there is no name. Markup gives null. */
function fromName(raw: string): string | null {
  const bare = oneSpace(withoutTags(raw));
  if (EMAIL.test(bare)) return bare;
  const name = leadingName(bare);
  if (name) return name;
  for (const m of raw.matchAll(/<([^<>]*)>/g)) if (EMAIL.test(m[1].trim())) return m[1].trim();
  return null;
}

function personOf(lines: string[], read: Line[]): string | null {
  for (const l of lines) {
    const m = FIELD.exec(l);
    const v = m ? leadingName(m[1]) : null;
    if (v) return v;
  }
  for (const l of lines) {
    const m = FROM.exec(l);
    const v = m ? fromName(m[1]) : null;
    if (v && !SELF.has(v.toLowerCase())) return v;
  }
  for (const l of read) if (l.author && !isSelf(l)) return asName(l.author) ?? l.author;
  return null;
}

// ─── Amount ───

/**
 * An amount with a currency mark (₹, Rs, INR, USD, $), an optional unit (L, lakh, lac, crore, cr, k), "/-" and a "for 20
 * units" or "per set" tail ("for the lathe" is not a tail). It finds every amount the extract rules' PRICE pattern finds, and
 * also "₹4.5L" and "Rs 2 cr" (tests/unit/playground-rules.test.ts checks the cover).
 */
const CURRENCY_AMOUNT = /(?:₹|\$|\b(?:Rs|INR|USD)\.?)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:lakhs?|lacs?|crores?|cr|l|k)\b)?(?:\s?\/-)?(?:\s(?:for|per)\s(?:\d+\s[a-z]+|(?!(?:the|a|an|this|that|these|those|our|your|my|it|all|each)\b)[a-z]+))?/gi;
/** A number with an Indian unit and no currency mark: "12 lakh", "4.5L", "1.2 crore". "L" counts only as a capital: "5 l" is oil. */
// The digit run is taken whole (a lookahead and a back-reference act as an atomic group) and only from its first digit
// (not after a digit or "digit,"), so a long run like "1,1,1,..." is read once instead of once per digit with backtracking.
const UNIT_AMOUNT = /(?<!\d)(?<!\d,)\b(?=(\d[\d,]*))\1(?:\.\d+)?\s?(?:[Ll]akhs?|LAKHS?|[Ll]acs?|[Cc]rores?|CRORES?|L)\b/g;

/** Every amount in a text, in reading order, as typed. Where the two patterns overlap the earlier, then longer, match wins. */
export function amountsIn(text: string): string[] {
  const src = text.slice(0, PLAYGROUND_MAX_CHARS);
  const found = [...src.matchAll(CURRENCY_AMOUNT), ...src.matchAll(UNIT_AMOUNT)]
    .map((m) => ({ at: m.index, end: m.index + m[0].length, text: m[0] }))
    .sort((a, b) => a.at - b.at || b.end - a.end);
  const out: string[] = [];
  let end = -1;
  for (const f of found) {
    if (f.at < end) continue;
    out.push(oneSpace(f.text));
    end = f.end;
  }
  return out;
}

const amountOf = (text: string): string | null => amountsIn(text)[0] ?? null;

// ─── Promise or next step ───

const DAY = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun|tomorrow|tonight|today|next week|next month|this week|month[- ]end|end of (?:the )?(?:day|week|month)|EOD|EOW)";
/**
 * "Revised quote by Friday", "sample set before next week". The phrase is its clause: it starts after a full stop, comma or
 * semicolon, or at a word start, and the point in "4.5" is part of a number, not the end of a sentence.
 */
const BY_DAY = new RegExp(`(?<![\\p{L}\\p{N}'’]|\\d\\.)(?:[^.!?,;\\n]|\\.(?=\\d)){0,60}?\\b(?:by|before|till|until)\\s+${DAY}\\b`, "iu");
/** Hinglish: "Friday tak revised quote", "kal tak sample". */
const TAK = new RegExp(`(?<![\\p{L}\\p{N}'’]|\\d\\.)(?:[^.!?,;\\n]|\\.(?=\\d)){0,30}?\\b(?:${DAY}|kal|parson|parso)\\s+tak\\b(?:[^.!?\\n]|\\.(?=\\d)){0,50}(?![^.!?\\s])`, "iu");
/** A request or offer to share or send something: "Please share the spec sheet", "send the brochure". */
const SHARE_SEND = /\b(?:share|send|sending|sharing|bhej\w*)\s(?:[^.!?\n]|\.(?=\d)){2,60}(?![^.!?\s])/i;

const PROMISE_MAX = 120;

function tidy(v: string): string {
  const t = oneSpace(v).replace(/^[,;:\-–\s]+|[,;:\-–\s]+$/g, "");
  if (t.length <= PROMISE_MAX) return t;
  const cut = t.slice(0, PROMISE_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), PROMISE_MAX / 2))}…`;
}

function promiseOf(read: Line[]): string | null {
  // The extract rules read "[date] Sender: text" or "Sender: text"; a normalised copy keeps their author rule from taking
  // the date as a name. Curly apostrophes are straightened so "I’ll" reads like "I'll".
  const block = read.map((l) => (l.author ? `${l.author}: ${l.body}` : l.body).replace(/[‘’]/g, "'")).join("\n");
  const ruled = simulateExtract(`[source playground]\n${block}`).facts.find((f) => f.kind === "promise");
  if (ruled) return tidy(ruled.value);
  for (const re of [BY_DAY, TAK, SHARE_SEND]) {
    for (const l of read) {
      const m = re.exec(l.body);
      if (m && tidy(m[0]).length >= 3) return tidy(m[0]);
    }
  }
  return null;
}

// ─── Consent_Gate ───

/**
 * The clear-no rules of src/modules/revival/index.ts (isClearNo, AC-R10.1), copied because that module imports server code the
 * browser cannot bundle. tests/unit/playground-rules.test.ts fails if a rule there is missing here.
 */
export const CLEAR_NO_RULES: readonly RegExp[] = [
  /\bnot interested\b/i,
  /\bno,? thank(s| you)\b/i,
  /\b(please )?(stop|don'?t) (messag|contact|email|writ|send)\w*/i,
  /\b(remove|unsubscribe) me\b/i,
  /\bwe (have )?(decided|chose|went) (to go )?with (another|someone else|a different)\b/i,
  /\bwe('| a)re not (going ahead|proceeding|buying)\b/i,
  /\bnahi chahiye\b/i,
  /\bzarurat nahi\b/i,
  /\bmat (bhejo|bhejiye|karo)\b/i,
];

/**
 * Withdrawal words on top of the clear-no rules: a withdrawal, "do not contact", "stop" as a request (the whole message,
 * "please stop", "stop calling"), and the Hinglish "band karo". "Non-stop" and "bus stop" are not requests.
 */
export const WITHDRAW_RULES: readonly RegExp[] = [
  /\bwithdraw(?:s|n|ing|al)?\b/i,
  /\bdo not (?:contact|messag|email|call|send|writ|disturb|whatsapp)\w*/i,
  /\bdon'?t (?:call|disturb|whatsapp)\w*/i,
  /^\W*stop\W*$/i,
  /\bplease stop\b/i,
  /\bstop (?:call|whatsapp|follow)\w*/i,
  /\b(?:message |messages |call |calls )?band (?:karo|kar do|kijiye|karein)\b/i,
];

/** Minor cues: an age under 18, Class 9 to 12 (or 9th to 12th), a guardian, or "under 18". "Grade" is left out: bolts have grades. */
const AGE_RULES: readonly RegExp[] = [/\b(?:age|aged)\s*[:\-–]?\s*(\d{1,2})\b(?![.\d])/i, /\b(\d{1,2})\s*(?:years?|yrs?)\s*old\b/i, /\b(\d{1,2})\s*(?:saal|sal)\s*(?:ka|ki|ke)\b/i];
const MINOR_RULES: readonly RegExp[] = [
  /\b(?:class|std\.?|standard)\s*[:\-–]?\s*(?:9|10|11|12|IX|X|XI|XII)(?:th)?\b(?![.\d])/i,
  /\b(?:9|10|11|12)th\s*(?:class|std|standard)\b/i,
  /\bguardian\b/i,
  /\bunder[- ]?18\b/i,
];

const CUE_MAX = 60;
const cueText = (s: string): string => {
  const t = oneSpace(s);
  return t.length <= CUE_MAX ? t : `${t.slice(0, CUE_MAX)}…`;
};

/** The first withdrawal or clear-no words in a message, as typed, or null. */
export function withdrawalCue(body: string): string | null {
  for (const re of [...CLEAR_NO_RULES, ...WITHDRAW_RULES]) {
    const m = re.exec(body);
    if (m) return cueText(m[0]);
  }
  return null;
}

/** The first minor cue in a message, as typed, or null. An age counts only when it is under 18. */
export function minorCue(body: string): string | null {
  for (const re of AGE_RULES) {
    const m = re.exec(body);
    if (m && Number(m[1]) < 18) return cueText(m[0]);
  }
  for (const re of MINOR_RULES) {
    const m = re.exec(body);
    if (m) return cueText(m[0]);
  }
  return null;
}

function gateOf(read: Line[]): { gate: PlaygroundGate; cue: string | null } {
  const theirs = read.filter((l) => !isSelf(l));
  for (const l of theirs) {
    const cue = withdrawalCue(l.body);
    if (cue) return { gate: "withdrawn", cue };
  }
  for (const l of theirs) {
    const cue = minorCue(l.body);
    if (cue) return { gate: "minor", cue };
  }
  return { gate: "valid", cue: null };
}

function outcomeOf(gate: PlaygroundGate, cue: string | null): string {
  if (gate === "withdrawn") return `Blocked: the text says “${cue ?? ""}”, so nothing is drafted and any waiting draft stays blocked.`;
  if (gate === "minor") return `Held: the text mentions “${cue ?? ""}”, so nothing is drafted until a guardian's receipt is recorded.`;
  return "Consent valid: no withdrawal, clear no or minor cue in the text, so a draft can wait for your approval.";
}

/** Reads one snippet (CR1-R28.2). Pure and synchronous: the same text always gives the same result. */
export function runPlayground(text: string): PlaygroundResult {
  const src = (typeof text === "string" ? text : "").slice(0, PLAYGROUND_MAX_CHARS);
  const lines = src.split(/\r?\n/).filter((l) => l.trim() !== "");
  const read = lines.map(readLine);
  const { gate, cue } = gateOf(read);
  return { person: personOf(lines, read), amount: amountOf(src), promise: promiseOf(read), gate, cue, outcome: outcomeOf(gate, cue) };
}

// ─── Output card words ───

export interface PlaygroundBadge {
  label: string;
  /** The pill tint in styles/components.css. */
  tone: "leaf" | "sun" | "coral";
}

/** One gate badge per outcome (Addendum 15.14 D1). */
export const GATE_BADGES: Readonly<Record<PlaygroundGate, PlaygroundBadge>> = {
  valid: { label: "Consent valid · draft ready for approval", tone: "leaf" },
  minor: { label: "Held: under 18, needs a guardian receipt", tone: "sun" },
  withdrawn: { label: "Blocked: withdrawn or clear no", tone: "coral" },
};

export interface PlaygroundView {
  person: string;
  badge: PlaygroundBadge;
  amount: string;
  /** False when nothing was quoted, so the island shows "None quoted" without the highlight. */
  amountFound: boolean;
  next: string;
  outcome: string;
}

/** The output card's words (CR1-R28.2): a fallback for every value that was not found. */
export function playgroundView(r: PlaygroundResult): PlaygroundView {
  return {
    person: r.person ?? "No name found",
    badge: GATE_BADGES[r.gate],
    amount: r.amount ?? "None quoted",
    amountFound: r.amount !== null,
    next: r.promise ?? "Review the thread",
    outcome: r.outcome,
  };
}
