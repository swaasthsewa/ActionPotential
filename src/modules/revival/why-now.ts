// Why-now chips of the Deal_Autopsy card (original task 55, CR-01 task 28.2; CR1-R36.3, AC-R10.7; page spec D4 "Why-now chips").
// Pure: the caller reads the person's own records and the Clock.
//   - Fact chips come first, each from one of the person's own records with its quote: an overdue promise, the last quote,
//     an updated spec (their stated need), the booth visit. The first fact chip is preselected.
//   - Generic chips follow: the financial-year budget close and an open dispatch slot. They are the user's choice of words,
//     never preselected, hold no digits and carry no evidence, so they can never ground a number in the draft.
// Each chip has a short label (from the user's side: "The sample set you promised is ready") and the reason it puts in the
// editable reason box, written as a line of the message to the person ("The sample set I promised is ready.").
import { formatInr, rupeeAmountsIn } from "../../views/money.ts";

export type WhyNowKind = "promise" | "quote" | "spec" | "visit" | "budget_close" | "dispatch_slot";

export interface WhyNowEvidence {
  /** The source id the revival draft cites: `fact:<chip id>`. */
  sourceId: string;
  /** The record's own words, verbatim. */
  quote: string;
  /** A Simulator read the record (facts.simulated), so the chip shows *Simulated*. */
  simulated: boolean;
}

export interface WhyNowChip {
  /** Stable within the person's records: `promise:<fact id>`, `quote:<id>`, `generic:budget_close`. */
  id: string;
  kind: WhyNowKind;
  /** True for a chip built from the person's own records. */
  fact: boolean;
  label: string;
  /** The text the chip puts in "Selected reason (editable)", and the reason the draft is written with. */
  reason: string;
  preselected: boolean;
  evidence: WhyNowEvidence | null;
}

/** A `promise_due` fact: the due date of a promise the user made, with the promise's quote. */
export interface PromiseRecord {
  id: string;
  /** YYYY-MM-DD. */
  due: string;
  quote: string;
  simulated: boolean;
}

/** A quoted price: a price fact, or an interaction whose summary states a rupee amount. */
export interface QuoteRecord {
  id: string;
  quote: string;
  /** Paise, when the quote states one rupee amount it can be read from. */
  amountMinor: number | null;
  /** ISO time of the quote, or null when no date is on record. */
  at: string | null;
  /** The interaction that holds the quote, for the seismograph marker. */
  interactionId: string | null;
  simulated: boolean;
}

/** A need the person stated (a `need` fact). */
export interface SpecRecord {
  id: string;
  value: string;
  quote: string;
  at: string | null;
  simulated: boolean;
}

/** A booth visit: a capture of the person at an Event. */
export interface VisitRecord {
  id: string;
  event: string;
  at: string;
}

export interface WhyNowRecords {
  promises: readonly PromiseRecord[];
  quotes: readonly QuoteRecord[];
  specs: readonly SpecRecord[];
  visits: readonly VisitRecord[];
  /** The deal's quoted value in paise, so the quote that states it is the one chosen. */
  dealValueMinor?: number | null;
}

export const GENERIC_CHIPS: readonly Pick<WhyNowChip, "id" | "kind" | "label" | "reason">[] = [
  {
    id: "generic:budget_close",
    kind: "budget_close",
    label: "Before the financial-year budget closes in March",
    reason: "This may help before the financial-year budget closes in March.",
  },
  { id: "generic:dispatch_slot", kind: "dispatch_slot", label: "A dispatch slot is open this week", reason: "A dispatch slot is open this week." },
];

const MAX_ITEM_CHARS = 60;
const tidy = (s: string): string => s.replace(/\s+/g, " ").trim().replace(/[.,;:!?]+$/, "");
const short = (s: string): string | null => {
  const t = tidy(s);
  return t.length >= 2 && t.length <= MAX_ITEM_CHARS ? t : null;
};

/** A message line without the "[date] Sender:" or "From:" prefix a chat or mail line starts with. */
const messageText = (quote: string): string => quote.replace(/^\s*\[[^\]]*\]\s*/, "").replace(/^[^:\n]{1,60}:\s+/, "");

/**
 * What a promise was about, from its quote: "I will send the revised quote by Friday" gives "revised quote", and the Hinglish
 * "Main kal tak sample set bhej dunga" gives "sample set". Null when the promise names no thing to send.
 */
export function promisedItem(quote: string): string | null {
  const text = messageText(quote);
  const en = /\b(?:I(?:'ll| will| shall)|we(?:'ll| will)|will)\s+(?:send|share|bring|email|forward|get you|mail)\s+(?:you\s+|over\s+)?(?:the\s+|a\s+|an\s+|our\s+|your\s+)?([^.,;!?\n]+?)(?=\s+(?:by|on|before|tomorrow|today|tonight|next|this|after|in|to|over)\b|[.,;!?\n]|$)/i.exec(text);
  if (en) return short(en[1]);
  const hi = /(?:\btak\s+|^(?:main|hum|mai)\s+)?([a-z][a-z ]*?)\s+(?:bhej|share kar|de)\s+(?:dunga|dungi|denge|doonga|doongi|deta hoon|deti hoon)\b/i.exec(text);
  if (hi) {
    const item = tidy(hi[1]).replace(/^(?:main|hum|mai|kal|aaj|parso|parson)\s+(?:tak\s+)?/i, "").replace(/^\w+\s+tak\s+/i, "");
    return /^(?:kal|aaj|main|hum|details?)$/i.test(item) ? null : short(item);
  }
  return null;
}

/** "need 2,000 notebooks before term starts" gives "2,000 notebooks before term starts". */
export const specItem = (value: string): string | null => short(value.replace(/^\s*(?:we\s+need|need|needs|looking for|require|requirement for|wants?)\s+/i, ""));

const newestFirst = <T extends { at: string | null }>(xs: readonly T[]): T[] =>
  [...xs].sort((a, b) => (b.at === null ? -Infinity : Date.parse(b.at)) - (a.at === null ? -Infinity : Date.parse(a.at)) || 0);

/** The quote the chip and the seismograph use: the newest one that states the deal's value, else the newest one. */
export function lastQuote(records: Pick<WhyNowRecords, "quotes" | "dealValueMinor">): QuoteRecord | null {
  const ordered = newestFirst(records.quotes.filter((q) => q.quote.trim() !== ""));
  const value = records.dealValueMinor ?? null;
  return (value !== null && value > 0 ? ordered.find((q) => q.amountMinor === value) : undefined) ?? ordered[0] ?? null;
}

/** The amount a quote states, in paise: its own amount, else the first rupee amount in its words. */
const amountOf = (q: QuoteRecord): number | null => q.amountMinor ?? rupeeAmountsIn(q.quote)[0] ?? null;

/** The chips for one person, fact chips first (CR1-R36.3). `today` is the Clock's date (YYYY-MM-DD) in the workspace. */
export function whyNowChips(records: WhyNowRecords, today: string): WhyNowChip[] {
  const facts: Omit<WhyNowChip, "preselected">[] = [];
  const evidence = (id: string, quote: string, simulated: boolean): WhyNowEvidence => ({ sourceId: `fact:${id}`, quote, simulated });

  // An overdue promise: the oldest one past its date first, since it has waited longest.
  const overdue = [...records.promises].filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.due) && p.due < today && p.quote.trim() !== "").sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))[0];
  if (overdue) {
    const item = promisedItem(overdue.quote);
    const id = `promise:${overdue.id}`;
    facts.push({
      id,
      kind: "promise",
      fact: true,
      label: item ? `The ${item} you promised is ready` : "What you promised is ready",
      reason: item ? `The ${item} I promised is ready.` : "What I promised is ready.",
      evidence: evidence(id, overdue.quote, overdue.simulated),
    });
  }

  const quote = lastQuote(records);
  if (quote) {
    const amount = amountOf(quote);
    const id = `quote:${quote.id}`;
    facts.push({
      id,
      kind: "quote",
      fact: true,
      label: "An updated quote is ready",
      // The amount is written from the quote itself, so its digits are in the evidence the draft is checked against.
      reason: amount !== null && amount > 0 ? `I have an updated quote for you, following the ${formatInr(amount)} one.` : "I have an updated quote for you.",
      evidence: evidence(id, quote.quote, quote.simulated),
    });
  }

  const spec = newestFirst(records.specs).map((s) => ({ s, item: specItem(s.value) })).find((x) => x.item !== null);
  if (spec?.item) {
    const id = `spec:${spec.s.id}`;
    facts.push({ id, kind: "spec", fact: true, label: `Updated details for ${spec.item}`, reason: `I have updated details for ${spec.item}.`, evidence: evidence(id, spec.s.quote, spec.s.simulated) });
  }

  const visit = newestFirst(records.visits.filter((v) => v.event.trim() !== ""))[0];
  if (visit) {
    const id = `visit:${visit.id}`;
    const event = tidy(visit.event);
    facts.push({ id, kind: "visit", fact: true, label: `You met at ${event}`, reason: `We met at ${event}.`, evidence: evidence(id, visit.event, false) });
  }

  return [
    ...facts.map((c, i) => ({ ...c, preselected: i === 0 })),
    ...GENERIC_CHIPS.map((g) => ({ ...g, fact: false, preselected: false, evidence: null })),
  ];
}

export interface ReasonChoice {
  /** The radio value: a chip id, or nothing. */
  chip?: unknown;
  /** "Selected reason (editable)". */
  reasonNow?: unknown;
  /** The text the box held when the page was drawn (a hidden field). */
  reasonDefault?: unknown;
}

/**
 * The reason a Revive submits and the chip that backs it (CR1-R36.3, CR1-R36.4). The chip id is looked up in the chips the
 * server built, never trusted as text. The typed reason wins, except when it is still the text the page was drawn with: then
 * the chosen chip's reason is used, so choosing another chip works without script, where the box cannot follow the choice.
 */
export function resolveReason(form: ReasonChoice, chips: readonly WhyNowChip[]): { reason: string; chip: WhyNowChip | null } {
  const chip = typeof form.chip === "string" ? (chips.find((c) => c.id === form.chip) ?? null) : null;
  const typed = typeof form.reasonNow === "string" ? form.reasonNow.trim() : "";
  const drawn = typeof form.reasonDefault === "string" ? form.reasonDefault.trim() : null;
  if (chip && (typed === "" || typed === drawn)) return { reason: chip.reason, chip };
  return { reason: typed, chip };
}
