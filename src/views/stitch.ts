// View-model for the Stitch_Board on /people/[id] (CR-01 tasks 25.1, 25.2 and 27.1: CR1-R33.1 to CR1-R33.4, CR1-R33.6,
// CR1-R35, AC-R34.13; Addendum 15.14 D3). Pure: no I/O, no React. The records come from src/views/stitch-store.ts; the island
// is components/stitch/stitch-board.tsx, which renders this view and only switches the active fact.
// Every fact keeps the words it was read from and where they are: a WhatsApp export line, a mailbox thread, a card region or
// a signed receipt. A source line is never shortened past the quote, and no text from the URL is ever shown.
import type { CardField, ExtractedCard } from "../modules/cards/index.ts";
import { RETENTION } from "../modules/consent/retention.ts";
import type { Basis, Channel, ConsentPurpose, Method } from "../modules/consent/types.ts";
import { lineOfQuote } from "../modules/imports/line-ref.ts";
import { DEFAULT_UTC_OFFSET_MINUTES } from "../modules/next-action/step.ts";
import { dayLabel, localDay } from "./day-label.ts";
import { formatInr } from "./money.ts";
import { initials, MAX_SOURCES, veins } from "./stitch-geometry.ts";
import { mergeUndoBlock, type MergeSnapshotRecord } from "./unstitch.ts";

// ---------- records (what the store reads) ----------

export type StitchSourceKind = "card" | "whatsapp" | "mail" | "booth_receipt";

/** A chat window or mail thread the person's Timeline links to (through their interactions). */
export interface ConversationItemRecord {
  id: string;
  kind: "whatsapp" | "mail";
  occurredAt: string | null;
  text: string;
  /** source_items.raw_ref: the export line of each text line (src/modules/imports/line-ref.ts), or null. */
  rawRef: string | null;
  /** The person is only named in this item (every interaction of theirs on it is a mention); these are the messages naming them. */
  mentions: string[] | null;
}

export interface FactRecord {
  id: string;
  kind: string;
  value: string;
  quote: string | null;
  /** The source item id (with or without dashes), or null for a fact held on the person alone. */
  sourceRef: string | null;
  confidence: "high" | "medium" | "low" | null;
  status: "proposed" | "confirmed";
  simulated: boolean;
  aiPurpose: string | null;
  aiModel: string | null;
}

export interface CardRecord {
  captureId: string;
  /** How the card's details were taken (captures.source, CR-01 task 50.2). Absent reads as a card photo. */
  source?: "card_photo" | "badge_qr";
  eventName: string | null;
  capturedAt: string;
  /** The read card with its regions while it is kept (null once confirmed, or for a card saved without a reading). */
  card: ExtractedCard | null;
  /** The flat saved fields (name, title, organisation, phone, email, website). */
  fields: Record<string, string>;
  hasPhoto: boolean;
  simulated: boolean;
  reviewedAt: string | null;
}

export interface ReceiptRecord {
  id: string;
  purpose: ConsentPurpose;
  channel: Channel;
  basis: Basis;
  method: Method;
  keyId: string;
  capturedAt: string;
  /** The event name for a booth receipt, from its evidence (event:<id>). */
  eventName: string | null;
  /** For a staff note (demo re-consent), the note. */
  note: string | null;
  /** Seq of the receipt's granted event, and of the newest withdrawal of its purpose (any receipt), or null. */
  grantedSeq: number | null;
  purposeWithdrawnSeq: number | null;
  /** Every event seq on this receipt (granted and withdrawn), for the ledger range. */
  seqs: number[];
}

export interface DealRecord {
  valueMinor: number | null;
  lastActivityAt: string | null;
}

export interface GateRecord {
  /** The Consent_Gate's answers for follow_up on each channel (CR1-R2: the same gate the drafts use). */
  decisions: { channel: Channel; allowed: boolean; reason: string | null }[];
  minor: boolean;
}

export interface StitchRecord {
  personId: string;
  name: string;
  organisation: string | null;
  items: ConversationItemRecord[];
  facts: FactRecord[];
  card: CardRecord | null;
  receipts: ReceiptRecord[];
  gate: GateRecord;
  /** Every merge of the workspace (applied and undone), so an undo that a later merge blocks is known. */
  merges: MergeSnapshotRecord[];
  /** The ids (uuid) of this person and the people merged into it. */
  joinedIds: string[];
  deal: DealRecord | null;
  stallWindowDays: number;
  /** The workspace clock, ISO (AC-R27.7). */
  now: string;
}

export interface StitchViewer {
  role: "owner" | "staff";
  demo: boolean;
}

// ---------- the view ----------

export interface StitchSourceView {
  id: string;
  kind: StitchSourceKind;
  kindLabel: string;
  label: string;
  rawLine: string;
  /** The vein's SVG path and the y where it leaves the left edge. */
  vein: { y: number; d: string };
}

export interface StitchFactView {
  id: string;
  label: string;
  value: string;
  sourceId: string;
  /** The short source pill on the fact button, for example "WhatsApp L412". */
  pill: string;
  /** "sun" for an overdue promise (Addendum 15.14 D3), otherwise "plum". */
  pillTone: "plum" | "sun";
  /** The exact words, shown in the Source line box (AC-R34.13). */
  quote: string;
  /** Where the words are, in plain words: "WhatsApp export, line 412". */
  where: string;
  /** The status pill's trace sentence. */
  trace: string;
  /** The card X-ray field id (for example `title:0`) when the fact was read from the card. */
  cardField: string | null;
  confidence: string;
  status: string;
  simulated: boolean;
  /** "Read by chat_extract (model simulator)", or "Read by a fixed rule". */
  provenance: string;
}

export interface StitchMergeView {
  id: string;
  /** "Matched on the email address and the normalised name." */
  sentence: string;
  /** The matched value, shown to members only on screen (the audit row never holds it). */
  value: string | null;
  joinedName: string;
  at: string;
  /** Why Undo is not offered now, or null. */
  undoBlocked: string | null;
}

export interface StitchView {
  personId: string;
  title: string;
  initials: string;
  summary: string;
  basis: { label: string; tone: "leaf" | "coral" | "sun" };
  simulated: boolean;
  gate: { open: boolean; pill: string; synapseLabel: string; reason: string | null };
  sources: StitchSourceView[];
  facts: StitchFactView[];
  /** The fact active before any script runs, so the page reads well without it. */
  initialFactId: string | null;
  idleTrace: string;
  recommended: string;
  revive: { href: string; disabledReason: string | null };
  /** "View public receipt" is for owners only, and never shows a token (it links to /consent). */
  receiptHref: string | null;
  merges: StitchMergeView[];
  mergeNote: string;
  /** "Test consent gate block" or "Record new consent (demo)", only in a demo copy (CR1-R33.5). */
  gateTest: { action: "block" | "restore"; label: string } | null;
  emptySources: string | null;
}

const DAY_MS = 86_400_000;
const MAX_FACTS = 8;
const MAX_LINE_CHARS = 400;
const clip = (s: string, n = MAX_LINE_CHARS): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const bare = (id: string): string => id.replace(/-/g, "").toLowerCase();
const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;
const day = (iso: string | null): string | null => {
  const d = localDay(iso, DEFAULT_UTC_OFFSET_MINUTES);
  return d ? dayLabel(d) : null;
};

export const SOURCE_KIND_LABELS: Record<StitchSourceKind, string> = {
  card: "Card read",
  whatsapp: "WhatsApp export",
  mail: "Mailbox thread",
  booth_receipt: "Signed receipt",
};
/** The card node's label when its details came from a badge QR code (AC-R3.6). */
export const BADGE_QR_LABEL = "Badge QR";
const ORDER: StitchSourceKind[] = ["card", "whatsapp", "mail", "booth_receipt"];

export const METHOD_LABELS: Record<Method, string> = {
  self_qr: "booth QR",
  card_given: "card given",
  staff_verbal: "told staff",
  import_existing_conversation: "existing conversation",
  guardian_link: "guardian link",
};
export const BASIS_LABELS: Record<Basis, string> = { consent: "consent", voluntary_provision: "voluntary provision" };
const PURPOSE_WORDS: Record<ConsentPurpose, string> = {
  follow_up: "follow-ups",
  marketing_email: "marketing email",
  marketing_whatsapp: "marketing on WhatsApp",
  event_updates: "event updates",
  admissions_updates: "admissions updates",
};

const FACT_LABELS: Record<string, string> = {
  price: "Quoted price",
  promise_due: "Promise tracked",
  promise: "Promise",
  need: "Need",
  objection: "Objection",
  email: "Email address",
  phone: "Phone number",
  organisation: "Organisation",
};
/** The order facts are listed in: what matters for the next message first. */
const FACT_ORDER = ["price", "promise_due", "promise", "need", "objection", "card", "email", "phone", "organisation", "basis"];

const CARD_FIELDS: { key: "title" | "organisation" | "phone" | "email"; id: string; label: string }[] = [
  { key: "title", id: "title:0", label: "Role" },
  { key: "phone", id: "phone:0", label: "Phone on the card" },
  { key: "email", id: "email:0", label: "Email on the card" },
  { key: "organisation", id: "organisation:0", label: "Organisation on the card" },
];

// ---------- gate and basis ----------

const live = (r: ReceiptRecord): boolean => r.grantedSeq !== null && r.grantedSeq > (r.purposeWithdrawnSeq ?? 0);

/**
 * What a minor's Stitch_Board says once a guardian confirmed through their Guardian_Request link (AC-R38.4, AC-R38.5): the
 * guardian's receipt covers follow-ups only, so the Consent_Gate still refuses every revival and every marketing purpose.
 */
export const GUARDIAN_FOLLOW_UP = "Follow-up allowed under the guardian's consent; no revival or marketing";
export const MINOR_NO_REVIVAL = "They are marked as a minor, so no revival may be drafted";

/** A live follow_up receipt a guardian gave on their link (method guardian_link). */
const guardianReceipt = (r: ReceiptRecord): boolean => r.method === "guardian_link" && r.purpose === "follow_up" && live(r);

export function gateState(rec: Pick<StitchRecord, "gate" | "receipts">): StitchView["gate"] & { withdrawn: boolean; guardian: boolean } {
  const allowed = rec.gate.decisions.some((d) => d.allowed);
  // A minor's follow-ups open only under a guardian's live receipt, the rule the Consent_Gate applies (it ignores the
  // student's own receipts); the board reads that receipt as well as the gate's answer.
  const guardian = rec.gate.minor && allowed && rec.receipts.some(guardianReceipt);
  const open = rec.gate.minor ? guardian : allowed;
  const withdrawn = rec.receipts.some((r) => r.purpose === "follow_up" && r.purposeWithdrawnSeq !== null && !live(r));
  let reason: string | null = null;
  if (!open) {
    const reasons = rec.gate.decisions.map((d) => d.reason ?? "");
    if (rec.gate.minor) reason = "They are marked as a minor, so no follow-up may be drafted";
    else if (reasons.some((r) => r.includes("could not be checked"))) reason = "The consent check could not run, so drafting is stopped";
    else if (withdrawn || reasons.some((r) => r.includes("withdrawn"))) reason = "Consent withdrawn: drafting stopped for this person";
    else reason = "No basis for follow-ups yet: ask them first";
  }
  return {
    open,
    withdrawn,
    guardian,
    pill: open ? "Gate open · draft permitted" : "Gate blocked · draft blocked",
    synapseLabel: open ? "Gate open" : "Gate blocked",
    reason,
  };
}

export function basisPill(rec: Pick<StitchRecord, "gate" | "receipts">): StitchView["basis"] {
  const g = gateState(rec);
  if (!g.open) return g.withdrawn ? { label: "Consent withdrawn", tone: "coral" } : { label: rec.gate.minor ? "Basis: none for a minor" : "No basis yet", tone: g.withdrawn || rec.gate.minor ? "coral" : "sun" };
  // For a minor only the guardian's receipt counts, as in the Consent_Gate.
  const followUps = rec.receipts.filter((r) => r.purpose === "follow_up" && live(r) && (!rec.gate.minor || r.method === "guardian_link"));
  const bases = [...new Set(followUps.map((r) => BASIS_LABELS[r.basis]))];
  const methods = [...new Set(followUps.map((r) => METHOD_LABELS[r.method]))];
  return { label: `Basis: ${[...bases, ...methods].join(" + ")}`, tone: "leaf" };
}

// ---------- sources ----------

interface Located {
  kind: StitchSourceKind;
  /** "WhatsApp export, line 412" or "Mailbox thread “Bulk chart paper order”". */
  where: string;
  /** The same place inside the trace sentence: "the WhatsApp export, line 412,". */
  traceFrom: string;
  pill: string;
  line: string;
}

/** The subject of a mail thread (the first "Subject:" header in its text). */
export function mailSubject(text: string): string | null {
  const m = /^Subject: *(.*)$/m.exec(text);
  const s = m?.[1]?.trim();
  return s ? clip(s, 120) : null;
}

/** The text line of an item that holds the quote, or the quote itself. */
function lineHolding(text: string, quote: string): string {
  const first = quote.split("\n")[0]?.trim() ?? "";
  if (first) for (const l of text.split("\n")) if (l.includes(first)) return clip(l);
  return clip(quote);
}

function locateInItem(item: ConversationItemRecord, quote: string): Located {
  if (item.kind === "whatsapp") {
    const n = lineOfQuote(item.text, item.rawRef, quote);
    return {
      kind: "whatsapp",
      where: n ? `WhatsApp export, line ${n}` : "WhatsApp export",
      traceFrom: n ? `the WhatsApp export, line ${n},` : "the WhatsApp export",
      pill: n ? `WhatsApp L${n}` : "WhatsApp",
      line: lineHolding(item.text, quote),
    };
  }
  const subject = mailSubject(item.text);
  return {
    kind: "mail",
    where: subject ? `Mailbox thread “${subject}”` : "Mailbox thread",
    traceFrom: subject ? `the mailbox thread “${subject}”` : "the mailbox thread",
    pill: "Mailbox",
    line: lineHolding(item.text, quote),
  };
}

/** The first line written by the other side (not "You"), for a node with no fact of its own. */
function firstTheirLine(item: ConversationItemRecord): string {
  if (item.mentions && item.mentions[0]) return lineHolding(item.text, item.mentions[0]);
  if (item.kind === "mail") {
    const body = item.text.split(/\n\n/).find((b, i) => i > 0 && b.trim() !== "" && !/^From: /.test(b));
    return clip(body ?? item.text.split("\n")[0] ?? "");
  }
  const l = item.text.split("\n").find((x) => !/^(\[[^\]]*\] )?You: /.test(x));
  return clip(l ?? item.text.split("\n")[0] ?? "");
}

function receiptLine(r: ReceiptRecord): string {
  const d = day(r.capturedAt) ?? "an unknown date";
  const what = PURPOSE_WORDS[r.purpose];
  if (r.method === "self_qr") return `Agreed on ${d}${r.eventName ? ` at ${r.eventName}` : ""} (${what})`;
  if (r.method === "staff_verbal") return `Told staff on ${d} (${what})${r.note ? `: ${clip(r.note, 80)}` : ""}`;
  if (r.method === "card_given") return `Gave a card on ${d} (${what})`;
  return `Wrote to you first, recorded on ${d} (${what})`;
}

/** A receipt shown as its own node: an in-person basis (booth QR or told staff). The newest one wins. */
const isBoothReceipt = (r: ReceiptRecord): boolean => r.method === "self_qr" || r.method === "staff_verbal";

// ---------- facts ----------

interface Draft extends Omit<StitchFactView, "sourceId" | "trace"> {
  kind: StitchSourceKind;
  traceFrom: string;
  order: number;
  /** For a conversation fact, the item it came from, so the node can show that item. */
  itemId: string | null;
}

function confidenceText(c: FactRecord["confidence"] | number | null): string {
  if (typeof c === "number") return `${Math.round(c * 100)}% sure`;
  if (c === "high") return "High confidence";
  if (c === "medium") return "Medium confidence";
  if (c === "low") return "Low confidence";
  return "Confidence not recorded";
}

export function provenanceText(aiPurpose: string | null, aiModel: string | null, simulated: boolean): string {
  if (!aiPurpose) return "Read by a fixed rule";
  const model = aiModel === "simulator" || (simulated && !aiModel) ? "the Simulator, no model called" : aiModel ? `model ${aiModel}` : "model not recorded";
  return `Read by ${aiPurpose} (${model})`;
}

function cardFieldOf(rec: CardRecord, key: (typeof CARD_FIELDS)[number]["key"]): { value: string; field: CardField | null } | null {
  const c = rec.card;
  const field = c ? (key === "phone" ? (c.phones[0] ?? null) : key === "email" ? (c.emails[0] ?? null) : c[key]) : null;
  // Once confirmed, the saved field is the truth; before that, what was read.
  const saved = typeof rec.fields[key] === "string" ? rec.fields[key]!.trim() : "";
  const value = rec.reviewedAt ? saved : (field?.value ?? saved);
  return value ? { value, field: rec.reviewedAt ? null : field } : null;
}

function factDrafts(rec: StitchRecord, at: Date): Draft[] {
  const items = new Map(rec.items.map((i) => [bare(i.id), i]));
  const out: Draft[] = [];
  const order = (k: string) => FACT_ORDER.indexOf(k) < 0 ? FACT_ORDER.length : FACT_ORDER.indexOf(k);
  const promiseQuotes = new Set(rec.facts.filter((f) => f.kind === "promise_due").map((f) => f.quote ?? ""));
  for (const f of rec.facts) {
    const label = FACT_LABELS[f.kind];
    if (!label || !f.quote) continue;
    // A low-confidence detail waits on the Review_Queue until someone confirms it (AC-R7.4); it is not stitched yet.
    if (f.confidence === "low" && f.status !== "confirmed") continue;
    if (f.kind === "promise" && promiseQuotes.has(f.quote)) continue;
    const item = f.sourceRef ? items.get(bare(f.sourceRef)) : undefined;
    if (!item) continue;
    // In a chat where they are only named, only the facts read from the lines naming them are theirs.
    if (item.mentions && !item.mentions.some((m) => lineHolding(item.text, m).includes(f.quote!.split("\n")[0]!.trim()))) continue;
    const loc = locateInItem(item, f.quote);
    let value = clip(f.value, 160);
    let pill = loc.pill;
    let pillTone: Draft["pillTone"] = "plum";
    if (f.kind === "promise_due") {
      const due = /^\d{4}-\d{2}-\d{2}/.test(f.value) ? f.value.slice(0, 10) : null;
      const overdue = due !== null && Date.parse(`${due}T23:59:59Z`) < at.getTime();
      value = due ? `${overdue ? "Overdue since" : "Due"} ${dayLabel(due)}` : value;
      if (overdue) {
        pill = "Overdue";
        pillTone = "sun";
      }
    }
    out.push({
      id: `fact:${f.id}`,
      kind: loc.kind,
      order: order(f.kind),
      itemId: item.id,
      traceFrom: loc.traceFrom,
      label,
      value,
      pill,
      pillTone,
      quote: clip(f.quote, 300),
      where: loc.where,
      cardField: null,
      confidence: confidenceText(f.confidence),
      status: f.status === "confirmed" ? "Confirmed by a member" : "Taken from the source",
      simulated: f.simulated,
      provenance: provenanceText(f.aiPurpose, f.aiModel, f.simulated),
    });
  }
  if (rec.card) {
    const c = rec.card;
    const badge = c.source === "badge_qr";
    for (const cf of CARD_FIELDS) {
      const got = cardFieldOf(c, cf.key);
      if (!got) continue;
      out.push({
        id: `card:${cf.id}`,
        kind: "card",
        order: order("card"),
        itemId: null,
        traceFrom: badge ? `the ${cf.label.toLowerCase()} in the badge QR` : `the ${cf.label.toLowerCase()} region of the card`,
        label: cf.label,
        value: clip(got.value, 160),
        pill: badge ? BADGE_QR_LABEL : "Card region",
        pillTone: "plum",
        quote: clip(got.value, 300),
        where: badge ? (c.eventName ? `Badge QR read at ${c.eventName}` : "Badge QR read") : c.eventName ? `Card read at ${c.eventName}` : "Card read",
        cardField: cf.id,
        confidence: c.reviewedAt ? "Checked by a member" : badge ? "From the badge QR" : confidenceText(got.field?.confidence ?? null),
        status: c.reviewedAt ? "Confirmed by a member" : badge ? "Read from the badge QR, not yet confirmed" : "Read from the card, not yet confirmed",
        simulated: c.simulated && !c.reviewedAt,
        provenance: c.reviewedAt ? "Confirmed by a member on the card review" : badge ? "Read from the badge QR code (no model called)" : provenanceText("card_extract", c.simulated ? "simulator" : null, c.simulated),
      });
    }
  }
  return out.sort((a, b) => a.order - b.order);
}

// ---------- the board ----------

function stalledDays(deal: DealRecord | null, at: Date): number | null {
  if (!deal?.lastActivityAt) return null;
  const t = Date.parse(deal.lastActivityAt);
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((at.getTime() - t) / DAY_MS));
}

export function summaryLine(sourceCount: number, deal: DealRecord | null, stallWindowDays: number, at: Date): string {
  const parts = [`${sourceCount} ${sourceCount === 1 ? "source" : "sources"} stitched into 1 timeline`];
  const days = stalledDays(deal, at);
  if (days !== null && days >= stallWindowDays) parts.push(`Stalled ${days} ${days === 1 ? "day" : "days"}`);
  if (deal?.valueMinor != null && Number.isSafeInteger(deal.valueMinor) && deal.valueMinor > 0) parts.push(`Quoted ${formatInr(deal.valueMinor)}`);
  return parts.join(" · ");
}

const MERGE_KIND: Record<string, string> = {
  shared_email: "the email address",
  shared_phone: "the phone number",
  same_conversation: "one conversation in the import",
};

export function mergeSentence(rule: string): string {
  if (rule === "reviewed") return "Joined by a reviewer from a possible duplicate on the Review page.";
  return `Matched on ${MERGE_KIND[rule] ?? "a shared detail"} and the normalised name.`;
}

export const MERGE_NOTE = "Role emails and shared booth phones are never merged automatically.";

export function mergeViews(rec: Pick<StitchRecord, "merges" | "joinedIds">): StitchMergeView[] {
  const joined = new Set(rec.joinedIds.map((i) => i.toLowerCase()));
  return rec.merges
    .filter((m) => m.status === "applied" && joined.has(m.survivorUuid.toLowerCase()))
    .sort((a, b) => b.seq - a.seq || a.id.localeCompare(b.id))
    .map((m) => ({
      id: m.id,
      sentence: mergeSentence(m.rule),
      value: m.rule === "shared_email" || m.rule === "shared_phone" ? m.value : null,
      joinedName: m.mergedName ?? "A person from an import",
      at: day(m.at) ?? "",
      undoBlocked: mergeUndoBlock(m, rec.merges),
    }));
}

function recommendedSentence(facts: StitchFactView[], gate: StitchView["gate"] & { guardian: boolean }, deal: DealRecord | null): string {
  if (!gate.open) return `${gate.reason ?? "Drafting is stopped"}. Nothing will be drafted until there is a valid basis.`;
  if (gate.guardian) return `${GUARDIAN_FOLLOW_UP}.`;
  const price = facts.find((f) => f.label === FACT_LABELS.price);
  const overdue = facts.find((f) => f.pill === "Overdue");
  const quote = price ? `the quote of ${price.value}` : deal?.valueMinor ? `the quote of ${formatInr(deal.valueMinor)}` : null;
  const promise = overdue ? `the promise ${overdue.value.charAt(0).toLowerCase()}${overdue.value.slice(1)}` : null;
  const parts = [quote, promise].filter((p): p is string => p !== null);
  if (parts.length === 0) return "Nothing is overdue: send a short, useful update when there is news.";
  return `Follow up on ${parts.join(" and ")}, quoting their own words.`;
}

export function stitchView(rec: StitchRecord, viewer: StitchViewer): StitchView {
  const at = new Date(rec.now);
  const who = firstName(rec.name);
  const drafts = factDrafts(rec, at);

  // One node per source kind, in the design's order. A conversation node shows the item behind its first fact.
  const firstItem = (kind: "whatsapp" | "mail") => {
    const withFact = drafts.find((d) => d.kind === kind && d.itemId)?.itemId;
    const list = rec.items.filter((i) => i.kind === kind);
    return list.find((i) => i.id === withFact) ?? [...list].sort((a, b) => (b.occurredAt ?? "").localeCompare(a.occurredAt ?? ""))[0] ?? null;
  };
  const booth = [...rec.receipts].filter(isBoothReceipt).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0] ?? null;
  const basisReceipt = [...rec.receipts].filter((r) => r.purpose === "follow_up" && (!rec.gate.minor || r.method === "guardian_link")).sort((a, b) => Number(live(b)) - Number(live(a)) || b.capturedAt.localeCompare(a.capturedAt))[0] ?? null;
  const nodes: Omit<StitchSourceView, "vein">[] = [];
  for (const kind of ORDER) {
    if (kind === "card" && rec.card) {
      const f = rec.card.fields;
      const line = [f.name, f.title, f.organisation].filter((x) => typeof x === "string" && x.trim()).join(" · ");
      const badge = rec.card.source === "badge_qr";
      const read = badge ? "Badge QR read" : "Card read";
      nodes.push({
        id: "src:card",
        kind,
        kindLabel: badge ? BADGE_QR_LABEL : SOURCE_KIND_LABELS.card,
        label: rec.card.eventName ? `${read} at ${rec.card.eventName}` : `${read} on ${day(rec.card.capturedAt) ?? "an unknown date"}`,
        rawLine: clip(line || (badge ? "A badge QR code" : "A business card")),
      });
    }
    if (kind === "whatsapp" || kind === "mail") {
      const item = firstItem(kind);
      if (!item) continue;
      const fact = drafts.find((d) => d.kind === kind && d.itemId === item.id);
      const line = fact ? lineHolding(item.text, fact.quote) : firstTheirLine(item);
      const loc = locateInItem(item, fact?.quote ?? line);
      nodes.push({ id: `src:${kind}`, kind, kindLabel: SOURCE_KIND_LABELS[kind], label: loc.where, rawLine: line });
    }
    if (kind === "booth_receipt" && booth) {
      nodes.push({ id: "src:booth_receipt", kind, kindLabel: SOURCE_KIND_LABELS.booth_receipt, label: `Signed receipt #${booth.grantedSeq ?? "?"}`, rawLine: receiptLine(booth) });
    }
  }
  const has = new Set(nodes.map((n) => n.kind));

  // The lawful basis is a fact too, traced to the node its method belongs to.
  if (basisReceipt) {
    const home: StitchSourceKind =
      isBoothReceipt(basisReceipt) && has.has("booth_receipt") ? "booth_receipt"
      : basisReceipt.method === "card_given" && has.has("card") ? "card"
      : basisReceipt.method === "import_existing_conversation" && has.has(basisReceipt.channel === "email" ? "mail" : "whatsapp") ? (basisReceipt.channel === "email" ? "mail" : "whatsapp")
      : has.has("booth_receipt") ? "booth_receipt" : (nodes[0]?.kind ?? "booth_receipt");
    if (has.has(home)) {
      const isLive = live(basisReceipt);
      drafts.push({
        id: `basis:${basisReceipt.id}`,
        kind: home,
        order: FACT_ORDER.indexOf("basis"),
        itemId: null,
        traceFrom: `signed receipt #${basisReceipt.grantedSeq ?? "?"}`,
        label: "Lawful basis",
        value: isLive ? `${BASIS_LABELS[basisReceipt.basis]}, ${METHOD_LABELS[basisReceipt.method]}` : "Withdrawn",
        pill: `Receipt #${basisReceipt.grantedSeq ?? "?"}`,
        pillTone: isLive ? "plum" : "sun",
        quote: receiptLine(basisReceipt),
        where: `Signed receipt #${basisReceipt.grantedSeq ?? "?"}`,
        cardField: null,
        confidence: "Signed and on the ledger",
        status: isLive ? "In force" : "Withdrawn",
        simulated: false,
        provenance: "Recorded by the basis recorder, no AI",
      });
    }
  }

  const sources = nodes.slice(0, MAX_SOURCES);
  const paths = veins(sources.length);
  const sourceViews: StitchSourceView[] = sources.map((n, i) => ({ ...n, vein: paths[i]! }));
  const byKind = new Map(sourceViews.map((s) => [s.kind, s]));

  const seen = new Set<string>();
  const facts: StitchFactView[] = [];
  for (const d of drafts) {
    const node = byKind.get(d.kind);
    if (!node) continue;
    const key = `${d.label}|${d.value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push({
      id: d.id,
      label: d.label,
      value: d.value,
      sourceId: node.id,
      pill: d.pill,
      pillTone: d.pillTone,
      quote: d.quote,
      where: d.where,
      trace: `Tracing ${d.traceFrom} to ${who}`,
      cardField: d.cardField,
      confidence: d.confidence,
      status: d.status,
      simulated: d.simulated,
      provenance: d.provenance,
    });
    if (facts.length >= MAX_FACTS) break;
  }

  const gate = gateState(rec);
  const gateView: StitchView["gate"] = { open: gate.open, pill: gate.pill, synapseLabel: gate.synapseLabel, reason: gate.reason };
  return {
    personId: rec.personId,
    title: rec.organisation ? `${rec.name} · ${rec.organisation}` : rec.name,
    initials: initials(rec.name),
    summary: summaryLine(sourceViews.length, rec.deal, rec.stallWindowDays, at),
    basis: basisPill(rec),
    simulated: facts.some((f) => f.simulated),
    gate: gateView,
    sources: sourceViews,
    facts,
    initialFactId: facts[0]?.id ?? null,
    idleTrace: facts.length > 0 ? `Hover, focus or click a fact to trace it to ${who}.` : "No confirmed facts to trace yet.",
    recommended: recommendedSentence(facts, { ...gateView, guardian: gate.guardian }, rec.deal),
    // A minor is never offered a revival, with or without a guardian's consent (the gate refuses use "revival").
    revive: { href: "/revival", disabledReason: !gate.open ? gate.reason : gate.guardian ? MINOR_NO_REVIVAL : null },
    receiptHref: viewer.role === "owner" && rec.receipts.length > 0 ? "/consent" : null,
    merges: mergeViews(rec),
    mergeNote: MERGE_NOTE,
    // Demo copies only: block withdraws through the person's receipts; once blocked, restoring needs a fresh consent.
    gateTest: !viewer.demo ? null : gate.open ? { action: "block", label: "Test consent gate block" } : { action: "restore", label: "Record new consent (demo)" },
    emptySources: sourceViews.length === 0 ? "No sources are linked to this person yet. Import a chat or a mailbox, or capture their card." : null,
  };
}

/** The status sentence for a fact, or the idle sentence when none is active. */
export { traceSentence } from "./stitch-trace.ts";

// ---------- the Audit lens (CR1-R35.3) ----------

export interface AuditRecord {
  /** The live ledger check: ok, broken at a seq, or null when it could not run. */
  verify: { ok: true } | { ok: false; firstBreakSeq: number } | null;
  rows: { at: string; actor: string; action: string; entity: string }[];
  lastDraftAt: string | null;
}

export interface AuditLensRow {
  term: string;
  detail: string;
  /** The requirement ids behind the claim (OD-U: technical references stay on the Audit lens). */
  refs: string;
}

export interface AuditLensView {
  rows: AuditLensRow[];
  facts: { label: string; value: string; provenance: string; simulated: boolean }[];
  audit: { at: string; action: string; actor: string }[];
  auditEmpty: string | null;
}

const ACTION_WORDS: Record<string, string> = {
  "person.unstitch": "Unstitched a merge",
  "person.status_change": "Status changed",
  "person.withdraw": "Withdrawal recorded",
  "review.merge": "Merged by a reviewer",
  "review.keep_apart": "Kept apart by a reviewer",
  "capture.review_confirm": "Card confirmed, photo deleted",
  "capture.photo_purge": "Unconfirmed card photo deleted",
  "draft.create": "Draft written",
  "draft.block": "Draft blocked",
  "draft.approve": "Draft approved",
  "draft.hand_over": "Draft handed over",
};

function actorWords(actor: string): string {
  if (actor.startsWith("person:")) return "The person";
  if (actor.startsWith("system:") || actor === "system" || actor.startsWith("job:")) return "The App";
  return "A member";
}

/** A key id short enough for one line: "demo-1a2b3c4d…" for a demo copy's long id. */
export const shortKeyId = (keyId: string): string => (keyId.length > 13 ? `${keyId.slice(0, 13)}…` : keyId);

export function auditLensView(rec: StitchRecord, audit: AuditRecord, view: StitchView): AuditLensView {
  const receipts = rec.receipts;
  const pairs = [...new Set(receipts.map((r) => `${r.basis}: ${r.method}`))];
  const seqs = receipts.flatMap((r) => r.seqs).sort((a, b) => a - b);
  const range = seqs.length > 0 ? (seqs[0] === seqs.at(-1) ? `seq ${seqs[0]}` : `seq ${seqs[0]} to ${seqs.at(-1)}`) : null;
  let verify: string;
  if (seqs.length === 0) verify = "No ledger events for this person yet";
  else if (audit.verify === null) verify = `${range}: the live check could not run just now`;
  else if (audit.verify.ok || audit.verify.firstBreakSeq > (seqs.at(-1) ?? 0)) verify = `${range} (SHA-256 intact, checked just now)`;
  else verify = `${range}: broken at seq ${audit.verify.firstBreakSeq}, checked just now`;
  const keys = [...new Set(receipts.map((r) => shortKeyId(r.keyId)))];
  const retention = [RETENTION.people, RETENTION.consent, RETENTION.source_text, RETENTION.card_photos];
  const draft = audit.lastDraftAt ? day(audit.lastDraftAt) : null;
  const rows: AuditLensRow[] = [
    {
      term: "Lawful basis",
      detail: pairs.length > 0 ? `${view.basis.label}. Methods: ${pairs.join("; ")}` : "No receipt is recorded for this person",
      refs: "AC-R36.1, AC-R36.3, AC-R36.7, AC-R36.8",
    },
    { term: "Ledger", detail: verify, refs: "AC-R37.1, AC-R37.4, AC-R12.8" },
    { term: "Signing key", detail: keys.length > 0 ? keys.join(", ") : "None yet", refs: "AC-R37.2" },
    { term: "Retention", detail: retention.map((r) => `${r.label}: ${r.window}`).join(". "), refs: retention.map((r) => r.ref).join(", ") },
    {
      term: "Grounding check",
      detail: `Every number in a draft must appear in a source. ${draft ? `The last draft for this person, on ${draft}, passed it when it was written.` : "No draft has been written for this person yet."}`,
      refs: "AC-R10.6c, CR1-R36.5",
    },
    { term: "AI provenance", detail: "Each value below names the AI purpose and model that read it, or the fixed rule.", refs: "CR1-R35.3, CR1-R14.1" },
  ];
  return {
    rows,
    facts: view.facts.map((f) => ({ label: f.label, value: f.value, provenance: f.provenance, simulated: f.simulated })),
    audit: audit.rows.slice(0, 20).map((r) => ({ at: day(r.at) ?? "", action: ACTION_WORDS[r.action] ?? r.action, actor: actorWords(r.actor) })),
    auditEmpty: audit.rows.length === 0 ? "No audit rows name this person yet." : null,
  };
}

// ---------- the lens switch (CR1-R35.1) ----------

export type Lens = "sales" | "audit";
export const parseLens = (v: string | undefined): Lens => (v === "audit" ? "audit" : "sales");
export const LENS_LABELS: Record<Lens, string> = { sales: "Sales action lens", audit: "DPDP audit lens" };

export function lensLinks(personId: string, current: Lens): { lens: Lens; label: string; href: string; current: boolean }[] {
  return (["sales", "audit"] as const).map((l) => ({ lens: l, label: LENS_LABELS[l], href: `/people/${encodeURIComponent(personId)}?lens=${l}#stitch`, current: l === current }));
}
