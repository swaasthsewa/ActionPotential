// What an import leaves behind once its people are resolved (tasks 19.3, 20.2; AC-R36.7, AC-R5.8, AC-R6.6, AC-R10.1).
// The pipeline calls `afterResolve` before its basis check, so the Consent_Gate already sees the Basis this records:
//  - interactions: one row per message or mail of the import, for the person whose Source_Item holds it. "You" lines and mails
//    from the user's own addresses (written as "From: You" by the importer) are outbound, the rest inbound. Inbound rows carry
//    clear_no = isClearNo(text); outbound rows NULL. Overlapping chat windows hold the same message twice, so a message is
//    keyed by direction, time, text and its repeat number inside the window, and kept once.
//  - import_existing_conversation (recordImportedConversation): channel email for a mailbox when the thread gives an address,
//    whatsapp for a chat when the chat gives a phone number; otherwise skipped with the reason. Never for a withdrawn or erased
//    person (a new receipt would reopen what they closed).
//  - promise_due facts: the due date of each promise the user made, read by the Next_Action_Engine (src/views/today-store.ts).
// Everything is keyed by import id and source, so running it again writes the same rows (AC-R29.7, AC-P3).
// `contactFacts` gives the pipeline the counterpart's address or phone number straight from the headers, so identity resolution
// can join threads from one address and the person can be reached.
// CR-02: a chat's stamped local times are read in the Workspace's zone and kept as UTC instants (CR2-R14.1); only the exact
// markers "You" and "me" are the user, and only a stamped line starts a message, so a contact cannot pose as the user
// (CR2-R14.4, speaker.ts); a number typed for a saved-name chat is a phone Fact that runs the steps again (CR2-R14.2).
// W3-G7 (CR2-R44.1): a group chat import records no basis for its buyers (SKIP_REASONS.group); interactions and promise
// dates are written as for any chat.
import { identityUuid } from "../identity/pg-store.ts";
import { normaliseEmail, normalisePhone, type IdentityPerson, type IdentityState } from "../identity/index.ts";
import { isClearNo } from "../revival/index.ts";
import type { PersonDirectory } from "../drafts/index.ts";
import type { ConsentStore } from "../consent/ledger/index.ts";
import type { BasisRecorder } from "../consent/gate/basis.ts";
import type { Channel } from "../consent/types.ts";
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { promiseDue } from "./promises.ts";
import { isUserLabel, USER_LABEL } from "./speaker.ts";
import { isChatSource } from "./sources.ts";
import { zonedToUtc } from "./time-zone.ts";

export const SUMMARY_MAX = 280;
/** Receipts need a notice version; imports show no notice, so the receipt names the path instead. */
export const IMPORT_NOTICE_VERSION = "import_existing_conversation";
export const MAIL_KIND = "mail_thread";
export const CHAT_KIND = "chat_window";

/**
 * Identity resolution's conversation key for a chat window (PipelineDeps.conversations): the windows of one WhatsApp import
 * with the same counterpart are one conversation, so they share the key and are one person. A group chat's windows are
 * labelled with their buyer (W3-G7), so each buyer has a key of their own.
 */
export const chatConversationKey = (importId: string, counterpart: string): string => `chat:${importId}:${counterpart}`;

export interface ConversationItem {
  /** The id the pipeline uses: the source_items uuid without dashes. */
  id: string;
  /** source_items.id. */
  uuid: string;
  kind: string;
  occurredAt: string | null;
  authorLabel: string | null;
  text: string;
}

export interface ConversationMessage {
  direction: "inbound" | "outbound";
  /** "You", or the sender as written. */
  from: string;
  /** ISO instant (UTC), or null when the export gave none. A chat's local time is read in the Workspace's zone (CR2-R14.1). */
  at: string | null;
  /** A chat message's local time as written in the export ("YYYY-MM-DDTHH:MM"); null for mail. Gives the local day it was said. */
  wall: string | null;
  text: string;
  /** The lines exactly as stored, to find which message a quote came from. */
  raw: string;
  subject: string | null;
}

const STAMP = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\] /;
const CHAT_SENDER = /^([^:\n]{1,60}): /;
const MAIL_HEAD = /(?:^|\n\n)From: ([^\n]*)\nDate: ([^\n]*)\nSubject: ([^\n]*)\n\n/g;

const isoOr = (v: string | null | undefined, fallback: string | null): string | null => {
  const ms = v ? Date.parse(v) : Number.NaN;
  return Number.isNaN(ms) ? fallback : new Date(ms).toISOString();
};

/**
 * The messages of a chat window. A message starts only on a line with a time stamp (every window line the importer writes
 * for a message has one), so a continuation line can never start a message of its own, whatever it says. Only the exact
 * markers "You" and "me" are the user (speaker.ts); a contact named "You" is written "You (contact)" by the importer.
 * A window with no stamp at all (an older fixture) is read by its speaker labels instead.
 */
function chatMessages(item: ConversationItem, timeZone?: string): ConversationMessage[] {
  const out: ConversationMessage[] = [];
  const other = item.authorLabel;
  const lines = item.text.split("\n");
  const stamped = lines.some((l) => STAMP.test(l));
  for (const line of lines) {
    const st = STAMP.exec(line);
    const rest = st ? line.slice(st[0].length) : line;
    let label: string | null = null;
    if (st || !stamped) {
      const said = CHAT_SENDER.exec(rest)?.[1] ?? null;
      if (said !== null && isUserLabel(said)) label = said;
      else if (other && rest.startsWith(`${other}: `)) label = other;
      else if (st) label = said;
    }
    const last = out[out.length - 1];
    if (label === null) {
      // A line of a message that runs over several lines.
      if (last) {
        last.text += `\n${line}`;
        last.raw += `\n${line}`;
      }
      continue;
    }
    const self = isUserLabel(label);
    const wall = st ? `${st[1]}T${st[2]}` : null;
    out.push({
      direction: self ? "outbound" : "inbound",
      from: self ? USER_LABEL : label,
      at: wall ? zonedToUtc(wall, timeZone) : item.occurredAt,
      wall,
      text: rest.slice(label.length + 2),
      raw: line,
      subject: null,
    });
  }
  return out;
}

function mailMessages(item: ConversationItem): ConversationMessage[] {
  const heads = [...item.text.matchAll(MAIL_HEAD)];
  return heads.map((h, i) => {
    const start = h.index! + h[0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index! : item.text.length;
    const from = h[1].trim();
    return {
      direction: from === "You" ? ("outbound" as const) : ("inbound" as const),
      from,
      at: isoOr(h[2], item.occurredAt),
      wall: null,
      text: item.text.slice(start, end).trim(),
      raw: item.text.slice(h.index!, end),
      subject: h[3].trim() || null,
    };
  });
}

/** The messages of one chat window or mail thread, in order. `timeZone` reads a chat's local times (default Asia/Kolkata). */
export function conversationMessages(item: ConversationItem, timeZone?: string): ConversationMessage[] {
  return item.kind === MAIL_KIND ? mailMessages(item) : chatMessages(item, timeZone);
}

/**
 * The time part of a message's row key. A chat message keeps the key it had before times were read in the Workspace's zone
 * (its local time with a "Z"), so running an older import again updates its rows instead of adding a second copy.
 */
const keyAt = (m: ConversationMessage): string | null => (m.wall ? `${m.wall}:00.000Z` : m.at);

export interface ContactFact {
  kind: "email" | "phone";
  value: string;
  quote: string;
  /** high: a header or sender line; medium: written in a message by the other side. */
  confidence: "high" | "medium";
}

const BODY_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BODY_PHONE = /\+?\d[\d -]{8,16}\d/g;

/**
 * The other side's address (mail thread) or phone number (a chat whose contact is not saved by name), read from the stored
 * header or sender line, plus, in a chat, each email address and phone number the other side wrote in a message ("Mera email
 * ... hai"). Identity resolution gives a number or address to the person the same line names, else to the writer
 * (identityItems). Each quotes its line exactly, so it passes the same evidence check as model output.
 */
export function contactFacts(src: { id: string; text: string }): ContactFact[] {
  const mail = /^From: [^\n]*\nDate: /.test(src.text);
  if (mail) {
    for (const line of src.text.split("\n")) {
      const m = /^From: (.+)$/.exec(line);
      if (!m || m[1].trim() === "You") continue;
      // The address as written (identity resolution lowercases it), so the value is part of the quote.
      const raw = /<([^<>\s]+)>/.exec(m[1])?.[1] ?? /([^\s<>"',;]+@[^\s<>"',;]+)/.exec(m[1])?.[1] ?? null;
      if (raw && normaliseEmail(raw)) return [{ kind: "email", value: raw, quote: line, confidence: "high" }];
    }
    return [];
  }
  const out: ContactFact[] = [];
  const seen = new Set<string>();
  let sender = false;
  const lines = src.text.split("\n");
  // In a stamped window only stamped lines name a speaker; a continuation line is part of the message above.
  const stamped = lines.some((l) => STAMP.test(l));
  let current: string | null = null;
  for (const line of lines) {
    const st = STAMP.exec(line);
    const rest = st ? line.slice(st[0].length) : line;
    const continuation = stamped && !st;
    const named = continuation ? undefined : CHAT_SENDER.exec(rest)?.[1]?.trim();
    if (!continuation) current = named ?? null;
    const who = continuation ? current : named;
    if (!who || isUserLabel(who)) continue;
    if (!sender && !continuation) {
      sender = true;
      if (normalisePhone(who)) out.push({ kind: "phone", value: who, quote: line, confidence: "high" });
    }
    const body = continuation ? line : rest.slice(rest.indexOf(": ") + 2);
    for (const m of body.matchAll(BODY_EMAIL)) {
      const key = `email|${m[0].toLowerCase()}`;
      if (normaliseEmail(m[0]) && !seen.has(key)) {
        seen.add(key);
        out.push({ kind: "email", value: m[0], quote: line, confidence: "medium" });
      }
    }
    for (const m of body.matchAll(BODY_PHONE)) {
      const value = m[0].trim();
      const e164 = normalisePhone(value);
      if (e164 && !seen.has(`phone|${e164}`)) {
        seen.add(`phone|${e164}`);
        out.push({ kind: "phone", value, quote: line, confidence: "medium" });
      }
    }
  }
  return out;
}

// ---------- a number added by hand (CR2-R14.2, W1-G2) ----------
//
// A chat whose other person is saved by name in the user's phone has no number in the export, so contactFacts finds none and
// the follow-through skips the basis ("no phone number in the chat"). The Import result then asks for the number. It is
// stored as a phone Fact on the chat's first window, so identity resolution gives it to the same person as every other
// contact detail, and the import's steps run again to record the basis and plan the follow-up.

/** The Fact's quote: where the number came from, since the chat itself does not hold it. */
export const MANUAL_CONTACT_QUOTE = "Added by a member on the import page";
export const MAX_CONTACT_INPUT = 40;

export type ContactInput = { ok: true; e164: string } | { ok: false; code: "empty" | "invalid" };

/** A typed WhatsApp number, as E.164 (a 10-digit Indian mobile number gets +91), or why it was refused. */
export function parseContactPhone(raw: unknown): ContactInput {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: false, code: "empty" };
  if (raw.length > MAX_CONTACT_INPUT) return { ok: false, code: "invalid" };
  const e164 = normalisePhone(raw);
  return e164 ? { ok: true, e164 } : { ok: false, code: "invalid" };
}

/** The deterministic Fact id (before identityUuid) of the number added to an import, so a second submit writes nothing new. */
export const manualContactKey = (importId: string): string => `import_contact:${importId}:phone`;

export interface ManualContactFact {
  key: string;
  kind: "phone";
  value: string;
  quote: string;
  /** The chat's first window (source_items id without dashes): its author is the chat's other person. */
  sourceId: string;
  /** A member typed it: high, and stored as confirmed, so identity resolution always reads it. */
  confidence: "high";
}

/** The phone Fact for a number added by hand to a chat import. Pure. */
export function manualContactFact(importId: string, firstWindowId: string, e164: string): ManualContactFact {
  return { key: manualContactKey(importId), kind: "phone", value: e164, quote: MANUAL_CONTACT_QUOTE, sourceId: firstWindowId.replace(/-/g, ""), confidence: "high" };
}

/** The pipeline round that runs an import's steps again after a number was added (PipelinePayload.round). */
export const CONTACT_ROUND = "contact";

const recordOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** True while a finished chat import's basis was skipped for want of the other person's number and none was added yet. */
export function needsCounterpartPhone(counts: Record<string, unknown>): boolean {
  if (counts.contact !== undefined && counts.contact !== null) return false;
  const skipped = recordOf(recordOf(counts.basis).skipped);
  const n = skipped[SKIP_REASONS.noPhone];
  return typeof n === "number" && n > 0;
}

/** True after a number was added and before the import's steps ran again with it (conversation-store saveSummary sets `ran`). */
export function counterpartPhonePending(counts: Record<string, unknown>): boolean {
  const c = recordOf(counts.contact);
  return c.added === true && c.ran !== true;
}

// ---------- the step ----------

export interface InteractionRow {
  id: string;
  personId: string;
  sourceItemId: string;
  channel: Channel;
  /** "mention": the person is named in someone else's message (mentionRows). */
  direction: "inbound" | "outbound" | "mention";
  occurredAt: string;
  summary: string;
  clearNo: boolean | null;
}

export interface PromiseDueRow {
  id: string;
  personId: string;
  importId: string;
  sourceId: string;
  due: string;
  quote: string;
  /** Inherited from the promise fact it is derived from (CR1-R14.1). */
  simulated: boolean;
}

export interface FollowThroughSummary {
  /** People with an import_existing_conversation receipt for this import. */
  recorded: number;
  /** People skipped, by reason. */
  skipped: Record<string, number>;
  interactions: number;
}

export interface ImportConversation {
  source: string;
  startedBy: string | null;
  signingKeyId: string;
  items: ConversationItem[];
  /** The Workspace's time zone (workspaces.timezone) for a chat's local times. Absent: Asia/Kolkata. */
  timeZone?: string;
  /** A WhatsApp group chat (W3-G7, CR2-R44.1): its buyers get interactions and promise dates, and no basis. */
  group?: boolean;
}

export interface PromiseFact {
  id: string;
  sourceId: string;
  value: string;
  quote: string;
  /** facts.simulated: a Simulator port wrote the promise (CR1-R14.1). Absent reads as false. */
  simulated?: boolean;
}

export interface FollowThroughPort {
  load(ws: string, importId: string): Promise<ImportConversation | null>;
  promiseFacts(ws: string, importId: string): Promise<PromiseFact[]>;
  /** Upsert by id. */
  saveInteractions(ws: string, rows: InteractionRow[]): Promise<void>;
  /** Upsert by id. */
  savePromiseDues(ws: string, rows: PromiseDueRow[]): Promise<void>;
  saveSummary(ws: string, importId: string, s: FollowThroughSummary): Promise<void>;
}

export interface FollowThroughDeps {
  port: FollowThroughPort;
  people: PersonDirectory;
  consent: Pick<ConsentStore, "receiptsForPerson">;
  /** The recorder for the Workspace's signing key; null when no key material is configured (the basis is then skipped). */
  recorder(signingKeyId: string): BasisRecorder | null;
}

export const SKIP_REASONS = {
  inactive: "withdrew or was erased",
  noContact: "no contact record",
  noEmail: "no email address in the thread",
  noPhone: "no phone number in the chat",
  noSigner: "receipts cannot be signed in this process",
  noMember: "no member is named on the import",
  group: "no basis is assumed from a group chat",
} as const;

const truncate = (s: string): string => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length <= SUMMARY_MAX ? one : `${one.slice(0, SUMMARY_MAX - 1)}…`;
};

/** Which person holds each Source_Item of the import (lowest person id first, so the answer is stable). */
function owners(state: IdentityState, itemIds: Set<string>): Map<string, IdentityPerson> {
  const out = new Map<string, IdentityPerson>();
  for (const p of [...state.people].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    for (const s of p.sourceItemIds) if (itemIds.has(s) && !out.has(s)) out.set(s, p);
  }
  return out;
}

/** Interaction rows for an import. Pure. */
export function interactionRows(ws: string, importId: string, items: ConversationItem[], ownerOf: Map<string, IdentityPerson>, timeZone?: string): InteractionRow[] {
  const rows = new Map<string, InteractionRow>();
  for (const item of [...items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const person = ownerOf.get(item.id);
    if (!person) continue;
    const repeats = new Map<string, number>();
    const channel: Channel = item.kind === MAIL_KIND ? "email" : "whatsapp";
    for (const m of conversationMessages(item, timeZone)) {
      if (!m.at || !m.text.trim()) continue;
      const base = `${m.direction}|${keyAt(m)}|${m.text}`;
      const n = (repeats.get(base) ?? 0) + 1;
      repeats.set(base, n);
      // The person is part of the key: two threads can hold the same words at the same minute (a stock reply), and without it
      // the second row overwrote the first one's person. Overlapping windows of one person's chat still give one row.
      const id = identityUuid(ws, `interaction:${importId}:${person.id}:${base}|${n}`);
      if (rows.has(id)) continue;
      rows.set(id, {
        id,
        personId: identityUuid(ws, person.id),
        sourceItemId: item.uuid,
        channel,
        direction: m.direction,
        occurredAt: m.at,
        summary: truncate(m.text),
        clearNo: m.direction === "inbound" ? isClearNo(m.text) : null,
      });
    }
  }
  return [...rows.values()];
}

/**
 * Timeline rows for people named in the import's messages (AC-R46.5): one row per message that names them, direction
 * 'mention', on the person who holds the mention (identityItems gives it the id `<item>~<name>`). Not a conversation with
 * them, so it records no Basis and is left out of "who wrote last". Pure.
 */
export function mentionRows(ws: string, importId: string, items: ConversationItem[], state: IdentityState, timeZone?: string): InteractionRow[] {
  const byItem = new Map(items.map((i) => [i.id, i] as const));
  const rows = new Map<string, InteractionRow>();
  for (const p of [...state.people].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    for (const ref of p.sourceItemIds) {
      const cut = ref.indexOf("~");
      const item = cut > 0 ? byItem.get(ref.slice(0, cut)) : undefined;
      if (!item) continue;
      const name = ref.slice(cut + 1);
      const channel: Channel = item.kind === MAIL_KIND ? "email" : "whatsapp";
      for (const m of conversationMessages(item, timeZone)) {
        if (!m.at || !m.text.replace(/\s+/g, " ").toLowerCase().includes(name)) continue;
        // Overlapping windows hold the same message: the key has no window in it, so it is kept once.
        const id = identityUuid(ws, `mention:${importId}:${p.id}:${keyAt(m)}|${m.from}|${m.text}`);
        if (!rows.has(id)) rows.set(id, { id, personId: identityUuid(ws, p.id), sourceItemId: item.uuid, channel, direction: "mention", occurredAt: m.at, summary: truncate(m.text), clearNo: null });
      }
    }
  }
  return [...rows.values()];
}

/** The message a fact's quote came from. */
export function messageOf(item: ConversationItem, quote: string): ConversationMessage | null {
  return conversationMessages(item).find((m) => m.raw.includes(quote) || m.text.includes(quote)) ?? null;
}

export interface PromiseLine {
  what: string;
  who: string | null;
  saidOn: string | null;
  due: string | null;
  quote: string;
  /** The promise fact was written by a Simulator port (CR1-R14.1). */
  simulated: boolean;
}

/** Who promised what and by when, for each promise fact of an import. Pure. */
export function promiseLines(facts: PromiseFact[], items: ConversationItem[]): PromiseLine[] {
  const byId = new Map(items.map((i) => [i.id, i] as const));
  const seen = new Set<string>();
  const out: PromiseLine[] = [];
  for (const f of facts) {
    const item = byId.get(f.sourceId);
    const msg = item ? messageOf(item, f.quote) : null;
    // The local day it was said: a chat's time as written (not its UTC instant, which is the day before late in the evening).
    const firstWall = item && item.kind !== MAIL_KIND ? (conversationMessages(item).find((m) => m.wall)?.wall ?? null) : null;
    const saidOn = (msg?.wall ?? msg?.at ?? firstWall ?? item?.occurredAt)?.slice(0, 10) ?? null;
    const key = `${f.value.trim().toLowerCase()}|${saidOn ?? ""}|${msg?.from ?? ""}`;
    if (seen.has(key)) continue; // the same message read in two overlapping windows
    seen.add(key);
    out.push({ what: f.value, who: msg?.from ?? null, saidOn, due: promiseDue(f.value, saidOn) ?? (msg ? promiseDue(msg.text, saidOn) : null), quote: f.quote, simulated: f.simulated === true });
  }
  return out;
}

export function createImportFollowThrough(deps: FollowThroughDeps) {
  return async function afterResolve(importId: string, state: IdentityState, ctx: WorkspaceContext): Promise<FollowThroughSummary | null> {
    const ws = ctx.workspaceId;
    const conv = await deps.port.load(ws, importId);
    if (!conv || conv.items.length === 0) return null;
    const itemIds = new Set(conv.items.map((i) => i.id));
    const ownerOf = owners(state, itemIds);

    const interactions = [...interactionRows(ws, importId, conv.items, ownerOf, conv.timeZone), ...mentionRows(ws, importId, conv.items, state, conv.timeZone)];
    await deps.port.saveInteractions(ws, interactions);

    const summary: FollowThroughSummary = { recorded: 0, skipped: {}, interactions: interactions.length };
    const skip = (reason: string) => (summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1);
    const people = [...new Map([...ownerOf.values()].map((p) => [p.id, p] as const)).values()];
    // A pasted chat is a chat too (W2-G5): its basis is on WhatsApp, like an export's.
    const isMail = !isChatSource(conv.source);
    const ref = `import:${importId}`;
    const recorder = deps.recorder(conv.signingKeyId);
    for (const person of people) {
      // A group chat records no basis for anyone in it (D7, compliance.md): the people the user chose as buyers exist, and
      // wait for a basis of their own (a booth form, a card, a reply in a one-to-one chat).
      if (conv.group === true) {
        skip(SKIP_REASONS.group);
        continue;
      }
      const contact = await deps.people.get(ws, person.id);
      if (!contact) {
        skip(SKIP_REASONS.noContact);
        continue;
      }
      if (contact.status !== "active") {
        skip(SKIP_REASONS.inactive);
        continue;
      }
      const channel: Channel = isMail ? "email" : "whatsapp";
      const address = isMail ? (person.emails[0] ?? null) : (person.phones[0] ?? null);
      if (!address) {
        skip(isMail ? SKIP_REASONS.noEmail : SKIP_REASONS.noPhone);
        continue;
      }
      const personId = identityUuid(ws, person.id);
      const existing = await deps.consent.receiptsForPerson(ws, personId);
      if (existing.some((r) => r.method === "import_existing_conversation" && r.evidenceRef === ref && r.channel === channel)) {
        summary.recorded++;
        continue;
      }
      if (!recorder) {
        skip(SKIP_REASONS.noSigner);
        continue;
      }
      // The receipt names the member who imported the conversation (consent_receipts.captured_by references members).
      if (!conv.startedBy) {
        skip(SKIP_REASONS.noMember);
        continue;
      }
      const mine = conv.items.filter((i) => person.sourceItemIds.includes(i.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
      const subject = isMail
        ? (mine.map((i) => conversationMessages(i).find((m) => m.subject)?.subject).find((s) => s) ?? "(no subject)")
        : `WhatsApp chat with ${mine[0]?.authorLabel ?? person.name ?? address}`;
      const personal: Record<string, string> = isMail ? { email: address } : { phone: address };
      if (person.name) personal.name = person.name;
      await recorder.recordImportedConversation(
        { personId, channel, conversationRef: ref, subject, capturedBy: conv.startedBy, noticeVersion: IMPORT_NOTICE_VERSION, personal },
        ctx,
      );
      summary.recorded++;
    }

    // Only promises the user made become due dates for the user's next action.
    const facts = await deps.port.promiseFacts(ws, importId);
    const byId = new Map(conv.items.map((i) => [i.id, i] as const));
    const dues: PromiseDueRow[] = [];
    for (const f of facts) {
      const item = byId.get(f.sourceId);
      const owner = ownerOf.get(f.sourceId);
      if (!item || !owner) continue;
      const [line] = promiseLines([f], [item]);
      if (line?.who !== "You" || !line.due) continue;
      dues.push({ id: identityUuid(ws, `promise_due:${f.id}`), personId: identityUuid(ws, owner.id), importId, sourceId: f.sourceId, due: line.due, quote: f.quote, simulated: f.simulated === true });
    }
    await deps.port.savePromiseDues(ws, dues);
    await deps.port.saveSummary(ws, importId, summary);
    return summary;
  };
}
