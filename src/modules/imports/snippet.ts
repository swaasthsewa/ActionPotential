// Paste and stitch (W2-G5; CR2-R26.1, CR2-R26.2, WIN-02): the core behind importSnippet. Pasted text becomes an import of
// source "paste" and runs the normal pipeline (the Injection_Check, the chat_extract purpose, identity resolution, facts whose
// Evidence is the matched line, src/modules/extract/pipeline). The text is data, never instructions (agent brief principle 7).
//
// - Size: at most MAX_SNIPPET_BYTES (20 kB of UTF-8) after line endings are normalised; longer text is refused with fixed
//   words and nothing is stored.
// - Idempotent (AC-P3): the import's file_hash is the SHA-256 of the normalised text, so the same text pasted again is the
//   earlier import (`duplicate`), and nothing new is stored or counted.
// - A WhatsApp-style paste ("25/03/2024, 10:05 - Name: text" or "[25/03/24, 10:05:12 AM] Name: text" lines from the first
//   line on) is read by the WhatsApp_Parser and windowed like an export, its times in the Workspace's zone. Who the user is:
//   a sender written exactly "You" or "me"; else, with one sender, every message is the other person's; with two, the import
//   asks "Which of these is you?" on /imports/[id] like an export; more than one other sender is a group chat and refused.
//   Dates that fit both orders are read day first (the order Indian phones use), so a short paste asks nothing about dates.
// - Any other text is free text: one message from the other person, stamped with the time it was pasted (the Workspace
//   clock, in the Workspace's zone), since it carries no time of its own. Its first line must name the sender ("Priya: ...");
//   without a name nobody could be stitched, so it is refused with words that show how. A first line that reads as the user
//   ("You: ...", "me: ...", look-alikes too) is refused: the user's own words alone import nobody, and pasted words can never
//   pose as the user's. Every later line is escaped like a continuation line (speaker.ts), so no line starts a message.
// - A photo is checked (JPEG or PNG, within the image limit) and then refused for now: the card reader runs on Expo Mode
//   captures with their review step, and a pasted chat has neither (docs/decisions.md, W2-G5). Nothing is stored.
import { now, type WorkspaceContext } from "../../platform/clock/index.ts";
import type { ParseResult } from "../import-whatsapp/index.ts";
import { dateRange, participantsOf } from "../../views/import-flows.ts";
import { inspect, sha256Hex, SIZE_LIMITS } from "../upload/index.ts";
import { MAX_SNIPPET_BYTES, type SnippetInput } from "./contracts.ts";
import { chatWindows, parseChat, type ImportWriteStore, type NewSourceItem } from "./index.ts";
import { PASTE_SOURCE } from "./sources.ts";
import { encodeLineRef } from "./line-ref.ts";
import { contactLabel, escapeContinuation, isSelfLike, isUserLabel } from "./speaker.ts";
import { knownTimeZone, utcToWall, zonedToUtc } from "./time-zone.ts";
import { pasterOf, type SnippetResult } from "./snippet-bind.ts";

/** Fixed words for each refusal; the route redirects with the code and /imports/new shows these words. */
export const SNIPPET_REFUSALS = {
  paste_empty: "Paste the chat text first. Nothing was imported.",
  paste_too_large: "That text is longer than 20 kB. Paste a shorter part of the chat, or export the whole chat and send the file. Nothing was imported.",
  paste_no_sender: "Start the text with the name of the person who wrote it, for example: Priya: Please send the price list. Nothing was imported.",
  paste_no_text: "No messages with text were found in the pasted chat. Nothing was imported.",
  paste_only_you: "Only you wrote in the pasted text, so there is nobody to import. Nothing was imported.",
  paste_group: "Group chats are not supported yet. Paste a chat with one other person. Nothing was imported.",
  paste_dates: "The dates in the pasted chat could not be read. Paste the lines as WhatsApp shows them, for example: 25/03/2024, 10:05 - Priya: Hello. Nothing was imported.",
  paste_photo: "A photo cannot be read with a pasted chat yet. Paste the text only; to read a business card, use Expo Mode on an event. Nothing was imported.",
  paste_photo_type: "The photo must be a JPEG or PNG. Nothing was imported.",
  paste_photo_too_large: "The photo is larger than 10 MB. Nothing was imported.",
} as const;
export type SnippetRefusalCode = keyof typeof SNIPPET_REFUSALS;
export const isSnippetRefusalCode = (v: unknown): v is SnippetRefusalCode => typeof v === "string" && Object.hasOwn(SNIPPET_REFUSALS, v);

/**
 * The largest form body POST /api/imports/paste reads, checked on Content-Length before a byte is read: 20 kB of text that a
 * browser may percent-encode to three bytes a byte, plus room for the other fields. Text that fits this and is still over
 * 20 kB once decoded is refused by importSnippet with the same words.
 */
export const PASTE_BODY_LIMIT = MAX_SNIPPET_BYTES * 3 + 4096;

const REFUSED = "SnippetRefused";

/** Thrown by importSnippet when the paste is refused. Nothing was stored. */
export class SnippetRefused extends Error {
  readonly code: SnippetRefusalCode;
  constructor(code: SnippetRefusalCode) {
    super(SNIPPET_REFUSALS[code]);
    this.name = REFUSED;
    this.code = code;
  }
}

/** True for a SnippetRefused, also across module copies (the bundler may load this file twice). */
export function isSnippetRefused(e: unknown): e is SnippetRefused {
  if (e instanceof SnippetRefused) return true;
  const x = (e as { name?: unknown; code?: unknown } | null | undefined) ?? null;
  return x !== null && x.name === REFUSED && isSnippetRefusalCode(x.code);
}

/** Line endings as "\n", no byte order mark, no blank lines before or after. Hashed and stored as is. */
export function normaliseSnippet(text: string): string {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  while (lines.length > 0 && lines[0]!.trim() === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  return lines.join("\n");
}

/** imports.file_hash of a paste: SHA-256 of the normalised text's UTF-8. */
export const snippetHash = (normalised: string): string => sha256Hex(new TextEncoder().encode(normalised));

/** The user marker no sender can have: in a chat with one sender every message is the other person's. */
const NOBODY = "\u0000";

/**
 * A free-text first line "Name: text": a name of up to four words (letters, marks, dots, apostrophes, hyphens) or a phone
 * number, then ": ". No stamp and no brackets, so a WhatsApp line is never read as one.
 */
const SENDER_LINE = /^((?:[\p{L}\p{M}][\p{L}\p{M}.'\u2019-]*)(?: [\p{L}\p{M}][\p{L}\p{M}.'\u2019-]*){0,3}|\+?\d[\d ()-]{6,18}\d)[:\uFF1A] ?(.*)$/u;

export type SnippetPlan =
  | { kind: "chat"; parsed: ParseResult; me: string; counterpart: string; messageCount: number }
  | { kind: "question" }
  | { kind: "text"; sender: string }
  | { kind: "refused"; code: SnippetRefusalCode };

/**
 * How a normalised paste is read. A chat when its first line is a WhatsApp message line and at least one message has text and
 * a sender; free text otherwise, which needs a sender on its first line. Pure.
 */
export function planSnippet(text: string): SnippetPlan {
  const parsed = parseChat(PASTE_SOURCE, text);
  const first = parsed.messages[0];
  const chatLike = first !== undefined && !parsed.unparsed.some((u) => u.line < first.line) && parsed.messages.some((m) => m.kind === "text" && m.sender !== null);
  if (!chatLike) {
    const said = SENDER_LINE.exec(text.split("\n")[0] ?? "");
    const name = said?.[1]?.trim() ?? "";
    if (name === "") return { kind: "refused", code: "paste_no_sender" };
    if (isSelfLike(name)) return { kind: "refused", code: "paste_only_you" };
    return { kind: "text", sender: name };
  }
  if (parsed.dateOrder.status === "ambiguous") return { kind: "question" };
  if (parsed.dateOrder.status !== "resolved") return { kind: "refused", code: "paste_dates" };
  const people = participantsOf(parsed);
  const messageCount = people.reduce((n, p) => n + p.messageCount, 0);
  const self = people.filter((p) => isUserLabel(p.name));
  const others = people.filter((p) => !isUserLabel(p.name));
  if (self.length > 1) return { kind: "question" };
  if (others.length > (self.length === 1 ? 1 : 2)) return { kind: "refused", code: "paste_group" };
  if (others.length === 0) return { kind: "refused", code: "paste_only_you" };
  if (self.length === 1) return { kind: "chat", parsed, me: self[0]!.name, counterpart: others[0]!.name, messageCount };
  if (others.length === 2) return { kind: "question" };
  return { kind: "chat", parsed, me: NOBODY, counterpart: others[0]!.name, messageCount };
}

/**
 * The one Source_Item of a free-text paste: one message from `sender` at `wall` ("YYYY-MM-DDTHH:MM", the time it was pasted,
 * in `timeZone`), written as a window line "[YYYY-MM-DD HH:MM] Sender: text". Every line after the first is escaped as a
 * continuation line, so no pasted line starts a message or poses as the user (CR2-R14.4). Pure.
 */
export function pastedTextWindow(text: string, sender: string, wall: string, timeZone?: string): NewSourceItem {
  const lines = text.split("\n");
  const said = SENDER_LINE.exec(lines[0] ?? "");
  const label = contactLabel(sender);
  const body = said?.[2] ?? "";
  const rendered = [`[${wall.slice(0, 16).replace("T", " ")}] ${label}: ${body}`, ...lines.slice(1).map(escapeContinuation)];
  return {
    kind: "chat_window",
    occurredAt: zonedToUtc(wall, knownTimeZone(timeZone)),
    authorLabel: label,
    text: rendered.join("\n"),
    rawRef: encodeLineRef(lines.map((_, k) => k + 1)),
  };
}

function checkPhoto(photo: unknown): void {
  if (photo === undefined || photo === null) return;
  if (!(photo instanceof Uint8Array)) throw new SnippetRefused("paste_photo_type");
  if (photo.length === 0) return;
  if (photo.length > SIZE_LIMITS.image) throw new SnippetRefused("paste_photo_too_large");
  if (!inspect("image", photo).ok) throw new SnippetRefused("paste_photo_type");
  // A JPEG or PNG within the limit: still refused for now (see the head of this file).
  throw new SnippetRefused("paste_photo");
}

/** The normalised text, or the refusal. */
export function checkSnippetText(text: unknown): string {
  if (typeof text !== "string") throw new SnippetRefused("paste_empty");
  // A cheap bound before normalising: CR LF pairs at most halve the size, so text over twice the limit cannot fit.
  if (text.length > MAX_SNIPPET_BYTES * 2) throw new SnippetRefused("paste_too_large");
  const t = normaliseSnippet(text);
  if (t.trim() === "") throw new SnippetRefused("paste_empty");
  if (Buffer.byteLength(t, "utf8") > MAX_SNIPPET_BYTES) throw new SnippetRefused("paste_too_large");
  return t;
}

export interface SnippetDeps {
  store: Pick<ImportWriteStore, "create">;
  /** workspaces.timezone, to stamp a free-text paste and read a pasted chat's times (CR2-R14.1). */
  timeZone(workspaceId: string): Promise<string | null | undefined>;
  /** The system clock, for tests. */
  system?: () => Date;
}

/**
 * importSnippet's core: checks, plans and creates the import, with its Source_Items and pipeline job when no question is open
 * (the Postgres store writes both in the import's own transaction). Throws SnippetRefused, LimitRefused (a hard plan limit,
 * from the store) or a storage error; nothing is stored in any of these cases.
 */
export async function runSnippet(deps: SnippetDeps, input: SnippetInput, ctx: WorkspaceContext): Promise<SnippetResult> {
  checkPhoto(input?.photo);
  const text = checkSnippetText(input?.text);
  const plan = planSnippet(text);
  if (plan.kind === "refused") throw new SnippetRefused(plan.code);
  const ws = ctx.workspaceId;
  const base = { source: PASTE_SOURCE, fileHash: snippetHash(text), startedBy: pasterOf(ctx), errors: [], sizeBytes: Buffer.byteLength(text, "utf8") };
  if (plan.kind === "question") {
    const r = await deps.store.create(ws, { ...base, pendingText: text, status: "needs_answer", counts: { paste: "chat" } });
    return { importId: r.id, duplicate: !r.created };
  }
  const timeZone = knownTimeZone(await deps.timeZone(ws));
  let items: NewSourceItem[];
  let counts: Record<string, unknown>;
  if (plan.kind === "chat") {
    items = chatWindows(plan.parsed, plan.me, { timeZone });
    if (items.length === 0) throw new SnippetRefused("paste_no_text");
    const range = dateRange(plan.parsed);
    counts = { paste: "chat", total: items.length, processed: 0, failed: 0, messages: plan.messageCount, counterpart: plan.counterpart, from: range?.from ?? null, to: range?.to ?? null };
  } else {
    const wall = utcToWall(now(ctx, deps.system).toISOString(), timeZone);
    if (wall === null) throw new Error("the clock gave no time");
    const item = pastedTextWindow(text, plan.sender, wall, timeZone);
    items = [item];
    counts = { paste: "text", total: 1, processed: 0, failed: 0, messages: 1, counterpart: plan.sender, from: wall.slice(0, 10), to: wall.slice(0, 10) };
  }
  const r = await deps.store.create(ws, { ...base, pendingText: null, status: "processing", counts, items });
  return { importId: r.id, duplicate: !r.created };
}
