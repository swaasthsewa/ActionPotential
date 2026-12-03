// Card batch upload: the limits, the estimate's arithmetic and its words (CR-02 task W2-E6; CR2-R22.1; original AC-R4.1,
// AC-R4.2a, AC-R4.2b, AC-R4.8). Pure and browser-safe (it imports only src/views/money.ts), so the upload island
// (components/expo/card-batch-upload.tsx) shows the same words and figure as the server, which stores the estimate. The rules
// and the rates are in ./batch.ts.
import { formatInr } from "../../views/money.ts";

export const MAX_BATCH_CARDS = 200;
/** Without script the upload form takes this many photos per post, so a post stays near one Expo Mode capture's size. */
export const FILES_PER_POST = 5;
/** The demo copy's "Upload 12 sample cards". */
export const SAMPLE_BATCH_CARDS = 12;

/** How this site reads cards: the Simulator in Sandbox_Mode or when AI is not live, else the live model. */
export type CardReadMode = "sandbox" | "simulator" | "live";

export const CARD_GIVEN_LABEL = "These people gave me their cards for a follow-up";
export const CARD_GIVEN_HINT =
  "Tick this only if each person handed you their card so you could follow up. Otherwise no basis is recorded, and each person shows \"No basis to contact yet: ask first\".";

/**
 * One card's cost in ten-millionths of a rupee: input tokens x the input rate plus output tokens x the output rate, each rate
 * in ten-thousandths of a rupee per 1,000 tokens (src/ops/costing.ts). Whole numbers, so no rounding happens per card.
 */
export function perCardUnits(tokens: { inputTokens: number; outputTokens: number }, inputRateE4: number, outputRateE4: number): number {
  const u = tokens.inputTokens * inputRateE4 + tokens.outputTokens * outputRateE4;
  if (!Number.isSafeInteger(u) || u < 0) throw new RangeError("a card's cost must be a whole number of at least 0");
  return u;
}

/** The batch's cost in millionths of a rupee (micros): cards x one card's units / 10, rounded half up once. */
export function microsFor(cards: number, unitsPerCard: number): number {
  if (!Number.isSafeInteger(cards) || cards < 0 || !Number.isSafeInteger(unitsPerCard) || unitsPerCard < 0) throw new RangeError("cards and units must be whole numbers of at least 0");
  return Number((BigInt(cards) * BigInt(unitsPerCard) + 5n) / 10n);
}

/** "₹0", "less than ₹0.01", "₹0.25" or "₹1,23,456.78": rupees with Indian grouping, to the paisa, never a false zero. */
export function microsText(micros: number): string {
  if (!Number.isSafeInteger(micros) || micros < 0) throw new RangeError("micros must be a whole number of at least 0");
  if (micros === 0) return "₹0";
  if (micros < 10_000) return "less than ₹0.01";
  return formatInr(Math.floor((micros + 5_000) / 10_000));
}

export const cardsWord = (n: number): string => `${n} ${n === 1 ? "card" : "cards"}`;

/** What the estimate needs besides the number of cards. */
export interface EstimateBasis {
  mode: CardReadMode;
  /** No AI cost rate is configured, so a live read would be counted as ₹0. */
  rateMissing: boolean;
  unitsPerCard: number;
}

/** The estimate in plain words for the confirm step (AC-R4.2a, AC-R4.2b): zero and why with the Simulator. */
export function estimateWords(cards: number, b: EstimateBasis): string {
  if (b.mode === "sandbox") return `Estimated AI cost for ${cardsWord(cards)}: ₹0. Sandbox mode is on, so the Simulator reads these cards and no AI is paid for.`;
  if (b.mode === "simulator") return `Estimated AI cost for ${cardsWord(cards)}: ₹0. AI is not live on this site, so the Simulator reads these cards and no AI is paid for.`;
  if (b.rateMissing) return `Estimated AI cost for ${cardsWord(cards)}: not known. No AI cost rate is set on this site, so it reads ₹0, but the live AI reads these cards.`;
  return `Estimated AI cost for ${cardsWord(cards)}: up to ${microsText(microsFor(cards, b.unitsPerCard))} (about ${microsText(microsFor(1, b.unitsPerCard))} a card), from each card's token budget at the configured rate.`;
}

/** The number of cards a member typed or the page counted: a whole number from 1 to MAX_BATCH_CARDS, else null. */
export function parseCardCount(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_BATCH_CARDS ? n : null;
}

/** Words for a batch of more than MAX_BATCH_CARDS photos. */
export const TOO_MANY_WORDS = `A batch takes up to ${MAX_BATCH_CARDS} cards. Pick ${MAX_BATCH_CARDS} or fewer, and upload the rest as another batch.`;
