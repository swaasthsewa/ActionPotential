// Card batch upload, the rules (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; original AC-R4.1, AC-R4.2a, AC-R4.2b, AC-R4.8). Pure:
// no I/O, no clock. The store is ./batch-pg.ts, the site's budgets and rates ./batch-site.ts, the words ./batch-words.ts, the
// pages app/events/[id]/cards.
//
// A batch is up to MAX_BATCH_CARDS card photos for one event. It is made with its number of cards and the estimated AI cost
// of reading them, and nothing is read until a member confirms that estimate. Each card is then sent on its own (one photo
// per request, so no request body is larger than one Expo Mode capture) and becomes an ordinary capture, which the
// capture_process job reads and the card review shows.
//
// The estimate. Every card is read by two AI purposes: card_read (the photo to text regions, Vision) and card_extract (the
// regions to fields, text). The estimate takes each purpose's token budget (prompts/<purpose>/budget.json: maxInputTokens,
// and maxOutputTokens when set) as the tokens of one card, so it is an upper estimate: a call never reserves more. The
// tokens are priced with the costing helpers of src/ops/costing.ts at the configured rates (AI_COST_PER_1K_INPUT_INR and
// AI_COST_PER_1K_OUTPUT_INR), exactly, in millionths of a rupee (micros), rounded half up once per batch. When the Simulator
// reads the cards (Sandbox_Mode on, or AI_MODE not live) nothing is paid for, so the estimate is zero and the page says why.
//
// The basis (AC-R4.8). The confirm form asks "These people gave me their cards for a follow-up", unchecked by default. Only a
// tick records card_given on every card of the batch; otherwise each card is not_asked, so no basis is recorded and the
// Next_Action_Engine shows "No basis to contact yet: ask first".
import { rateOn, ratesFromConfig } from "../../ops/costing.ts";
import type { Agreement, Tag } from "../capture/index.ts";
import { CARD_READ, CARD_READ_RESERVE } from "./reader.ts";
import { MAX_BATCH_CARDS, microsFor, perCardUnits, type CardReadMode, type EstimateBasis } from "./batch-words.ts";

export * from "./batch-words.ts";

/** A batch has no booth conversation to judge interest by, so every card is tagged Warm (the middle tag). */
export const BATCH_TAG: Tag = "warm";
export const CARD_EXTRACT = "card_extract";
/** The AI purposes one card goes through, in order. */
export const BATCH_PURPOSES = [CARD_READ, CARD_EXTRACT] as const;
/** card_extract's input budget when its budget.json cannot be read (prompts/card_extract/budget.json says 1,500). */
export const CARD_EXTRACT_RESERVE = 1500;

export function cardReadMode(c: { sandboxMode: boolean; aiMode: string }): CardReadMode {
  if (c.sandboxMode) return "sandbox";
  return c.aiMode === "live" ? "live" : "simulator";
}

/** The tokens one card may use, summed over its purposes. */
export interface CardTokens {
  inputTokens: number;
  outputTokens: number;
}

/** One purpose's budget.json. */
export interface PurposeBudget {
  maxInputTokens?: number;
  maxOutputTokens?: number;
}

const tokensOf = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : fallback);

/** One card's tokens from the budgets of card_read and card_extract (null: unreadable, so the reserve is used). */
export function cardTokens(read: PurposeBudget | null, extract: PurposeBudget | null): CardTokens {
  return {
    inputTokens: tokensOf(read?.maxInputTokens, CARD_READ_RESERVE) + tokensOf(extract?.maxInputTokens, CARD_EXTRACT_RESERVE),
    outputTokens: tokensOf(read?.maxOutputTokens, 0) + tokensOf(extract?.maxOutputTokens, 0),
  };
}

export interface AiRates {
  inputPer1kInr: number;
  outputPer1kInr: number;
}

/**
 * What the estimate of any number of cards needs on `day` (YYYY-MM-DD): the read mode, one card's cost in units at the rates
 * in force that day (src/ops/costing.ts rateOn over the configured rates), and whether a needed rate is missing. A Simulator
 * read costs nothing, so its units are 0.
 */
export function estimateBasis(i: { tokens: CardTokens; rates: AiRates; mode: CardReadMode; day: string }): EstimateBasis {
  if (i.mode !== "live") return { mode: i.mode, rateMissing: false, unitsPerCard: 0 };
  const rates = ratesFromConfig(i.rates);
  const rin = rateOn(rates, "ai_input_per_1k", i.day);
  const rout = rateOn(rates, "ai_output_per_1k", i.day);
  const rateMissing = (i.tokens.inputTokens > 0 && rin.missing) || (i.tokens.outputTokens > 0 && rout.missing);
  return { mode: i.mode, rateMissing, unitsPerCard: perCardUnits(i.tokens, rin.valueE4, rout.valueE4) };
}

export interface BatchEstimate {
  cards: number;
  /** Millionths of a rupee, for the whole batch; 0 when the Simulator reads the cards. */
  micros: number;
  /** True when the Simulator reads the cards, so nothing is paid for. */
  simulated: boolean;
  basis: EstimateBasis;
}

/** The estimated AI cost of reading `cards` cards (AC-R4.2a); zero and simulated with the Simulator (AC-R4.2b). */
export function batchEstimate(cards: number, basis: EstimateBasis): BatchEstimate {
  if (!Number.isSafeInteger(cards) || cards < 1 || cards > MAX_BATCH_CARDS) throw new RangeError(`a batch has 1 to ${MAX_BATCH_CARDS} cards`);
  const simulated = basis.mode !== "live";
  return { cards, micros: simulated ? 0 : microsFor(cards, basis.unitsPerCard), simulated, basis };
}

/** The capture agreement every card of a batch gets: card_given only when the member ticked it (AC-R4.8). */
export const batchAgreement = (cardGiven: boolean): Agreement => (cardGiven ? "card_given" : "not_asked");

/**
 * The client capture id of card `index` of a batch: the same card sent twice is the same capture (AC-P7), and an index past
 * the batch's count has none. 3 + 32 + 1 + up to 3 characters, within captures' 8 to 64.
 */
export function batchClientId(batchId: string, index: number): string | null {
  const hex = batchId.toLowerCase().replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/.test(hex) || !Number.isSafeInteger(index) || index < 0 || index >= MAX_BATCH_CARDS) return null;
  return `cb-${hex}-${index}`;
}

/** The index of a batch card from its client id, or null for any other capture. */
export function batchIndexOf(clientId: string): number | null {
  const m = /^cb-[0-9a-f]{32}-(\d{1,3})$/.exec(clientId);
  return m ? Number(m[1]) : null;
}

/** The first `n` indexes from 0 to count - 1 that no card of the batch holds yet (the no-script form's next files). */
export function freeIndexes(count: number, taken: readonly number[], n: number): number[] {
  const used = new Set(taken);
  const out: number[] = [];
  for (let i = 0; i < count && out.length < n; i++) if (!used.has(i)) out.push(i);
  return out;
}
