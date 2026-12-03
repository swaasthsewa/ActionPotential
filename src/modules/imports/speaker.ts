// Who wrote a line of an imported chat or mail (CR2-R14.4, W1-G4; CR1-R50.2, CR-S08). Pure.
//
// Windows and threads write the user's own messages with one marker, "You" (USER_LABEL); "me" means the same (older fixtures
// and pasted text use it). The marker must not be spoofable by the other side, who controls their saved name and every line
// they write:
//  - a contact whose name reads as "You" or "me" (any case, full-width letters, invisible marks, look-alike Cyrillic or Greek
//    letters, quotes or brackets around it) is written as "<name> (contact)";
//  - a continuation line (the second and later lines of one message) that starts like a speaker line is escaped: a leading
//    "[" gets a backslash before it, and a "You:" or "me:" at its start gets a backslash before the colon ("You\:"), so the
//    text "You: ..." never appears at a line start for anyone but the user, and a quote of the spoofed words fails the
//    gateway's verbatim check (AC-P10);
//  - in a mail thread, a From name that reads as "You" is written "<name> (contact)", and a body line "From: ..." followed by
//    "Date: ..." (a fake mail header) becomes "From\: ...".
// The parser in conversation.ts reads a speaker only from a stamped line, and only the exact markers "You" or "me" as the user.

export const USER_LABEL = "You";
/** Speaker labels that mean the user, exactly as windows and pasted chats write them. */
export const SELF_LABELS: readonly string[] = ["You", "me"];
export const CONTACT_SUFFIX = " (contact)";

const SELF_FOLDED = new Set(["you", "me"]);
// Format and invisible characters that render as nothing (bidi marks, zero-width joiners, variation selectors, fillers).
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF]/g;
// Look-alike letters for y, o, u, m and e that NFKC keeps apart from the Latin ones.
const CONFUSABLE: Record<string, string> = {
  "\u0423": "y", "\u0443": "y", "\u03A5": "y", "\u04AE": "y", "\u04AF": "y", "\u028F": "y", "\u03B3": "y",
  "\u041E": "o", "\u043E": "o", "\u039F": "o", "\u03BF": "o", "\u1D0F": "o", "\u0585": "o", "\u0D20": "o",
  "\u03C5": "u", "\u057D": "u", "\u1D1C": "u", "\u0446": "u",
  "\u041C": "m", "\u043C": "m", "\u039C": "m", "\u1D0D": "m",
  "\u0415": "e", "\u0435": "e", "\u0395": "e", "\u03B5": "e", "\u0454": "e",
};
const EDGE = /^[\s"'`*_~()[\]{}<>.,!?|-]+|[\s"'`*_~()[\]{}<>.,!?|-]+$/g;

/** A label folded for comparison: NFKC, no invisible marks, look-alikes mapped, lower case, edge punctuation removed. */
export function foldLabel(label: string): string {
  return label
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/./gu, (c) => CONFUSABLE[c] ?? c)
    .toLowerCase()
    .replace(EDGE, "")
    .replace(/\s+/g, " ");
}

/** True when a label reads as the user's marker ("You" or "me") to a person or a model. */
export function isSelfLike(label: string | null | undefined): boolean {
  return typeof label === "string" && SELF_FOLDED.has(foldLabel(label));
}

/** True for the exact markers a window writes for the user. Only these count as the user's own lines. */
export function isUserLabel(label: string | null | undefined): boolean {
  return typeof label === "string" && SELF_LABELS.includes(label);
}

/** How a contact's name is written in a window: as written, or with " (contact)" when it reads as "You" or "me". */
export function contactLabel(name: string): string {
  return isSelfLike(name) ? `${name}${CONTACT_SUFFIX}` : name;
}

const LEADING_SPACE = /^[\s\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF]*/;

/**
 * A continuation line, escaped so it cannot read as the start of a new message: a leading "[" (a fake time stamp) gets a
 * backslash before it, and a speaker part that reads as "You" or "me" gets a backslash before its colon. Other lines are
 * returned unchanged, so most chats are stored exactly as exported.
 */
export function escapeContinuation(line: string): string {
  const lead = LEADING_SPACE.exec(line)?.[0] ?? "";
  let out = line;
  let rest = line.slice(lead.length);
  let head = lead;
  if (rest.startsWith("[") || rest.startsWith("\uFF3B")) {
    head = `${lead}\\`;
    // A fake stamp is skipped before the speaker is checked: "[2024-03-25 10:06] You: ..." is escaped twice.
    const close = rest.indexOf("]");
    if (close > 0 && close < 40) {
      head += rest.slice(0, close + 1);
      rest = rest.slice(close + 1);
    } else {
      head += rest;
      rest = "";
    }
    out = head + rest;
  }
  const colon = rest.search(/[:\uFF1A\uFE13\uFE55]/);
  if (colon > 0 && colon <= 40 && isSelfLike(rest.slice(0, colon))) out = `${head}${rest.slice(0, colon)}\\${rest.slice(colon)}`;
  return out;
}

/** A mail's From as written in a thread: "You" for the user's own address, else the header with a self-like name marked. */
export function mailFromLabel(from: string | null, own: boolean): string {
  if (own) return USER_LABEL;
  if (from === null) return "Unknown";
  const name = from.replace(/<[^<>]*>/g, "").trim();
  if (!isSelfLike(name)) return from;
  const addr = /<[^<>]*>/.exec(from)?.[0];
  return addr ? `${name}${CONTACT_SUFFIX} ${addr}` : `${name}${CONTACT_SUFFIX}`;
}

/** A mail body with fake headers escaped: a line "From: ..." directly followed by "Date: ..." becomes "From\: ...". */
export function escapeMailBody(body: string): string {
  const lines = body.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^From: /.test(lines[i]) && /^Date: /.test(lines[i + 1])) lines[i] = `From\\${lines[i].slice(4)}`;
  }
  return lines.join("\n");
}
