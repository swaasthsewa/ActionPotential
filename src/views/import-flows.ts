// View-models for the WhatsApp and mailbox import flows (tasks 19.3, 20.2). Pure: no I/O, no React, no AI call.
// CR-02 W3-G7 (CR2-R44.1, D7): a WhatsApp export with more than two people who wrote asks who the user is and which others
// are buyers (group_buyers, then group_ready); a pasted group chat is still refused (group_chat).
// UNVERIFIED under Next.js. This covers what happens after parsing and before extraction: who the user is, the date order
// question, the group chat refusal, the mailbox filter report and "You owe a reply". The extraction steps (chat_extract,
// email_extract), the promise list and recording import_existing_conversation are parked (docs/build-log.md).
import type { ParseResult, DateOrder } from "../modules/import-whatsapp/index.ts";
import type { MailboxResult, SkipReason, MailThread, ParsedMail } from "../modules/import-mailbox/index.ts";
import { counterpartPhonePending, needsCounterpartPhone } from "../modules/imports/conversation.ts";
import { isChatSource } from "../modules/imports/sources.ts";
import { chosenBuyers, isOwnParticipant, MAX_GROUP_BUYERS, type OwnParticipants } from "../modules/import-whatsapp/group.ts";

export const EXPORT_HELP = {
  android: "On Android: open the chat, tap the three dots, choose More, then Export chat, then Without media.",
  iphone: "On iPhone: open the chat, tap the contact name, choose Export Chat, then Without Media.",
} as const;

export const GROUP_CHAT_TEXT = "Group chats are not supported yet. No people were imported from this file and nothing was recorded.";
export const DATE_ORDER_LABELS: Record<DateOrder, string> = {
  dayFirst: "Day first (for example 25/03/2024 is 25 March)",
  monthFirst: "Month first (for example 03/25/2024 is 25 March)",
};

export interface Participant {
  name: string;
  messageCount: number;
}

/** Fixed words of the group chat question (W3-G7, CR2-R44.1). */
export const GROUP_TEXT = {
  who: "Which of these is you?",
  buyers: "Which of these are buyers?",
  buyersHint: `Tick each buyer, at most ${MAX_GROUP_BUYERS}. Only the people you tick are imported, one person each, and no basis to follow up is recorded from a group chat.`,
  ownLeftOut: "Your business's own numbers and names are not offered as buyers.",
  error: `Choose which of these is you and tick at least one buyer, at most ${MAX_GROUP_BUYERS}. Do not tick yourself.`,
  none: "No buyers were chosen, so nobody was imported from this group chat and nothing was recorded.",
  onlyOwn: "Only you and your business's own numbers wrote in this group chat, so there is nobody to import.",
} as const;

export type WhatsappFlowView =
  | { step: "unreadable"; sentence: string }
  | { step: "empty"; sentence: string }
  | { step: "date_order"; sentence: string; options: { value: DateOrder; label: string }[] }
  | { step: "who_are_you"; sentence: string; messageCount: number; range: { from: string; to: string } | null; participants: Participant[] }
  | { step: "group_chat"; sentence: string; counterparts: string[] }
  | {
      /** A group chat (W3-G7): who the user is, and which of the others are buyers, asked in one form. */
      step: "group_buyers";
      sentence: string;
      buyersSentence: string;
      messageCount: number;
      range: { from: string; to: string } | null;
      /** Everyone who wrote, for "Which of these is you?". */
      participants: Participant[];
      /** Who may be ticked as a buyer: every participant except the business's own. */
      candidates: Participant[];
      /** How many participants are the business's own and not offered. */
      ownLeftOut: number;
    }
  | { step: "ready"; sentence: string; counterpart: string; messageCount: number; range: { from: string; to: string } | null }
  | {
      step: "group_ready";
      sentence: string;
      me: string;
      /** The chosen buyers, in the order they first wrote. */
      buyers: string[];
      /** How many people wrote in the group, the user included. */
      participantCount: number;
      /** How many participants are the business's own and were not offered. */
      ownLeftOut: number;
      messageCount: number;
      range: { from: string; to: string } | null;
    };

export interface WhatsappFlowOptions {
  /**
   * True for a WhatsApp export: more than two people who wrote make a group chat, and the import asks for the buyers (W3-G7).
   * False (a pasted chat, and the default): a group chat is refused as before (AC-R5.4).
   */
  groups?: boolean;
  /** The buyers the user ticked (a group chat only). */
  buyers?: readonly string[] | null;
  /** The business's own numbers, addresses and names, never offered as buyers. */
  own?: OwnParticipants | null;
}

/** People who wrote in the chat, in order of first message. System lines have no sender and are not counted. */
export function participantsOf(r: Pick<ParseResult, "messages">): Participant[] {
  const counts = new Map<string, number>();
  for (const m of r.messages) {
    if (m.kind === "system" || m.sender === null) continue;
    counts.set(m.sender, (counts.get(m.sender) ?? 0) + 1);
  }
  return [...counts].map(([name, messageCount]) => ({ name, messageCount }));
}

export function dateRange(r: Pick<ParseResult, "messages">): { from: string; to: string } | null {
  const at = r.messages.map((m) => m.at).filter((a): a is string => a !== null).sort();
  return at.length === 0 ? null : { from: at[0].slice(0, 10), to: at[at.length - 1].slice(0, 10) };
}

const REFUSALS: Record<string, string> = {
  zip_unreadable: "The .zip file could not be read. Export the chat again and try once more.",
  zip_no_txt: "The .zip file has no chat text in it. Export the chat again.",
  too_large: "This chat file is larger than 50 MB. Export the chat again without media or for a shorter period.",
  internal_error: "The chat file could not be read. Nothing was imported.",
};

/**
 * Decides the next question for a parsed chat. `me` is the user's answer to "Which of these is you?"; it must be one of the
 * participants. Without `groups`, more than one sender besides the user means a group chat: no people, no Basis (AC-R5.4).
 * With `groups` (a WhatsApp export, W3-G7), more than two people who wrote make a group chat: the question asks who the
 * user is and which others are buyers, and the answer is ready once the user is a participant and between 1 and
 * MAX_GROUP_BUYERS buyers are ticked. The business's own numbers and names are never candidates (CR2-R44.1).
 */
export function whatsappFlowView(r: ParseResult, me: string | null = null, opts: WhatsappFlowOptions = {}): WhatsappFlowView {
  if (r.issue && REFUSALS[r.issue]) return { step: "unreadable", sentence: r.refusal ?? REFUSALS[r.issue] };
  const people = participantsOf(r);
  if (people.length === 0) return { step: "empty", sentence: "No messages were found in this file." };
  if (r.dateOrder.status === "ambiguous") {
    return {
      step: "date_order",
      sentence: "Which date order does this chat use?",
      options: r.dateOrder.possible.map((value) => ({ value, label: DATE_ORDER_LABELS[value] })),
    };
  }
  const range = dateRange(r);
  const messageCount = people.reduce((n, p) => n + p.messageCount, 0);
  if (opts.groups === true && people.length > 2) return groupFlow(people, me, opts, messageCount, range);
  if (me === null || !people.some((p) => p.name === me)) {
    return { step: "who_are_you", sentence: "Which of these is you?", messageCount, range, participants: people };
  }
  const others = people.filter((p) => p.name !== me);
  if (others.length > 1) return { step: "group_chat", sentence: GROUP_CHAT_TEXT, counterparts: others.map((p) => p.name) };
  if (others.length === 0) return { step: "empty", sentence: "Only you wrote in this chat, so there is nobody to import." };
  return { step: "ready", sentence: `Ready to read your chat with ${others[0].name}.`, counterpart: others[0].name, messageCount, range };
}

function groupFlow(people: Participant[], me: string | null, opts: WhatsappFlowOptions, messageCount: number, range: { from: string; to: string } | null): WhatsappFlowView {
  const candidates = people.filter((p) => !isOwnParticipant(p.name, opts.own));
  const ask: WhatsappFlowView = {
    step: "group_buyers",
    sentence: GROUP_TEXT.who,
    buyersSentence: GROUP_TEXT.buyers,
    messageCount,
    range,
    participants: people,
    candidates,
    ownLeftOut: people.length - candidates.length,
  };
  if (candidates.length === 0) return { step: "empty", sentence: GROUP_TEXT.onlyOwn };
  if (me === null || !people.some((p) => p.name === me)) return ask;
  if (!candidates.some((p) => p.name !== me)) return { step: "empty", sentence: GROUP_TEXT.onlyOwn };
  const buyers = chosenBuyers(
    people.map((p) => p.name),
    me,
    opts.buyers ?? [],
    opts.own,
  );
  if (buyers.length === 0 || buyers.length > MAX_GROUP_BUYERS) return ask;
  const sentence = `Ready to read the group chat for ${buyers.length} ${buyers.length === 1 ? "buyer" : "buyers"}.`;
  return { step: "group_ready", sentence, me, buyers, participantCount: people.length, ownLeftOut: people.length - candidates.length, messageCount, range };
}

// ---------- the other person's number, when the chat has none (CR2-R14.2, W1-G2) ----------

/** Fixed words for the `?error=` and `?done=` codes of POST /api/imports/[id]/contact. */
export const CONTACT_MESSAGES = {
  contact_empty: "Enter their WhatsApp number.",
  contact_invalid: "That does not look like a phone number. Enter the full number, for example +91 99999 01234.",
  contact_closed: "This import does not need a number any more. Nothing was changed.",
  contact_unavailable: "The number could not be saved right now. Nothing was changed. Try again in a moment.",
  contact_saved: "Number saved. The basis to follow up is being recorded, and this page checks again by itself.",
} as const;
export type ContactMessageCode = keyof typeof CONTACT_MESSAGES;

export const isContactCode = (v: unknown): v is ContactMessageCode => typeof v === "string" && Object.hasOwn(CONTACT_MESSAGES, v);

export interface ContactAskView {
  /** "ask": show the form; "pending": a number was added and the import's steps run again. */
  step: "ask" | "pending";
  heading: string;
  sentence: string;
  label: string;
  hint: string;
  button: string;
}

/**
 * The inline question when a chat's other person is saved by name, so the export has no number for them and no basis or
 * follow-up could be recorded. The number goes to the person through identity resolution; WhatsApp is the chat's channel,
 * so a number (not an email address) is what lets the follow-up go ahead.
 */
export function contactAskView(source: string, status: string, counts: Record<string, unknown>, counterpart: string | null): ContactAskView | null {
  if (!isChatSource(source) || status !== "done") return null;
  const who = counterpart?.trim() ? counterpart.trim().slice(0, 80) : "the other person";
  const base = {
    heading: `Add ${who}'s WhatsApp number`,
    label: "Their WhatsApp number",
    hint: "With the country code if it is not an Indian number, for example +91 99999 01234.",
    button: "Save the number",
  };
  if (needsCounterpartPhone(counts)) {
    return {
      step: "ask",
      ...base,
      sentence: `${who} is saved by name in your phone, so the chat has no number for them. Add it to record the basis to follow up on WhatsApp and plan the follow-up.`,
    };
  }
  if (counterpartPhonePending(counts)) return { step: "pending", ...base, sentence: CONTACT_MESSAGES.contact_saved };
  return null;
}

// ---------- mailbox ----------

export const SKIP_REASON_TEXT: Record<SkipReason, string> = {
  newsletter: "Newsletters and mailing lists",
  auto_reply: "Automatic replies",
  receipt: "Receipts and invoices",
  no_reply: "No-reply senders",
};

export interface OweReply {
  subject: string;
  /** Who wrote last. */
  from: string;
  lastAt: string | null;
  mailIndexes: number[];
}

export interface MailboxFlowView {
  sentence: string;
  kept: number;
  skipped: { reason: SkipReason; label: string; count: number }[];
  failed: number;
  bodyEmpty: number;
  threads: { subject: string; mails: number; basis: MailThread["basis"]; owesReply: boolean }[];
  /** "You owe a reply" list (AC-R6.7). */
  oweReply: OweReply[];
}

const addressOf = (from: string | null): string | null => {
  if (!from) return null;
  const m = /<([^<>\s]+)>/.exec(from) ?? /([^\s<>"',;]+@[^\s<>"',;]+)/.exec(from);
  return m ? m[1].toLowerCase() : null;
};

/**
 * True when the other side wrote last, so the user never replied to that mail (AC-R6.6). Earlier replies by the user in the same
 * thread do not count: the seed's owed thread (and the demo script's "9 threads with one You owe a reply") has them.
 * `mine` holds the user's addresses; with none given nothing is flagged, since "the other side" is unknown.
 */
export function owesReply(thread: MailThread, mails: Map<number, ParsedMail>, mine: ReadonlySet<string>): OweReply | null {
  const inThread = thread.mailIndexes.map((i) => mails.get(i)).filter((m): m is ParsedMail => m !== undefined);
  if (inThread.length === 0 || mine.size === 0) return null;
  const last = inThread[inThread.length - 1];
  const a = addressOf(last.from);
  if (a === null || mine.has(a)) return null;
  return { subject: thread.subject, from: a, lastAt: last.at, mailIndexes: thread.mailIndexes };
}

export function mailboxFlowView(r: MailboxResult, myAddresses: readonly string[]): MailboxFlowView {
  const mine = new Set(myAddresses.map((a) => a.trim().toLowerCase()).filter((a) => a !== ""));
  const byIndex = new Map(r.kept.map((m) => [m.index, m] as const));
  const reasons = new Map<SkipReason, number>();
  for (const s of r.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
  const oweReply: OweReply[] = [];
  const threads = r.threads.map((t) => {
    const owed = owesReply(t, byIndex, mine);
    if (owed) oweReply.push(owed);
    return { subject: t.subject, mails: t.mailIndexes.length, basis: t.basis, owesReply: owed !== null };
  });
  const sentence =
    r.issue === "too_large" ? (r.refusal ?? "This mailbox file is too large.")
    : r.issue ? "The mailbox file could not be read. Nothing was imported."
    : `${r.kept.length} ${r.kept.length === 1 ? "mail" : "mails"} kept, ${r.skipped.length} skipped.`;
  return {
    sentence,
    kept: r.kept.length,
    skipped: [...reasons].map(([reason, count]) => ({ reason, label: SKIP_REASON_TEXT[reason], count })),
    failed: r.failed.length,
    bodyEmpty: r.counts.bodyEmpty,
    threads,
    oweReply,
  };
}
