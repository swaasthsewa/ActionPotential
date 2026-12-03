// View-model for the /admin AI usage and budget tab (CR-01 task 52.4; CR1-R51.2, OD-W tab 4). Pure.
// Tokens per UTC day for the last 14 days (ai_usage, the same days the Gateway's budget store counts) against the daily budget
// AI_DAILY_TOKEN_BUDGET. Each day is one row with a bar whose width is a class step (`.usage-fill.w-N`, N in 4% steps, CSP
// allows no inline style), and the number. "Tokens per purpose" splits the same days by AI purpose and model (ai_usage_calls,
// CR-A01), with the input and output tokens, the calls and an estimated cost at the configured rates. "Items made" counts facts
// per Gateway purpose (facts.ai_purpose) and drafts.
import { groupIndian } from "./money.ts";
import { formatRate, rateE4 } from "../ops/costing.ts";
import { aiCostInr, type AiCostRates } from "../platform/ai-gateway/index.ts";

export const USAGE_DAYS = 14;
const DAY_MS = 86_400_000;

/** One purpose and model over the window (ai_usage_calls, CR-A01). */
export interface AiPurposeUsage {
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

export interface AiUsageRecord {
  days: { day: string; tokens: number }[];
  facts: { purpose: string; count: number }[];
  drafts: { total: number; simulated: number };
  /** Absent reads as no calls recorded. */
  purposes?: AiPurposeUsage[];
}

/** The UTC days shown, newest first, and the instant the item counts start at (00:00 UTC of the oldest day). */
export function usageWindow(at: Date): { from: string; to: string; since: string; days: string[] } {
  const today = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  const days = Array.from({ length: USAGE_DAYS }, (_, i) => new Date(today - i * DAY_MS).toISOString().slice(0, 10));
  const from = days[days.length - 1];
  return { from, to: days[0], since: `${from}T00:00:00.000Z`, days };
}

/**
 * The bar's width in whole percent of the daily budget: 4% steps from 0 to 100. Any use above zero shows at least one step,
 * and use at or over the budget fills the bar. A budget of 0 (AI switched off) fills the bar for any use at all.
 */
export function barStep(tokens: number, budget: number): number {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0;
  if (!Number.isFinite(budget) || budget <= 0 || tokens >= budget) return 100;
  return Math.min(100, Math.max(4, Math.round((tokens / budget) * 25) * 4));
}

/** Every class barStep can return, for the stylesheet test. */
export const BAR_STEPS: readonly number[] = Array.from({ length: 26 }, (_, i) => i * 4);

export const tokensText = (n: number): string => groupIndian(String(Math.max(0, Math.trunc(n))));

export const PURPOSE_WORDS: Record<string, string> = {
  chat_extract: "Read from WhatsApp chats",
  email_extract: "Read from email",
  card_extract: "Read from business cards",
  card_read: "Card photos read",
  signature_parse: "Read from email signatures",
  note_summarise: "Notes summarised",
  voice_transcribe: "Voice notes turned into text",
  stall_reason: "Stall reasons worked out",
  follow_up_draft: "Follow-up drafts written",
  revival_draft: "Revival drafts written",
};

/** Plain words for a Gateway purpose; an unknown purpose shows its name with spaces. */
export const purposeWords = (p: string): string => PURPOSE_WORDS[p] ?? p.replace(/_/g, " ");

export interface UsageDayView {
  day: string;
  label: string;
  tokens: string;
  /** Class names of the bar fill: `usage-fill w-N`, plus `over` at or above the budget. */
  fillClass: string;
  step: number;
  over: boolean;
  /** The row's words for a screen reader: day, tokens and share of the budget. */
  summary: string;
}

export interface PurposeSplitView {
  key: string;
  label: string;
  model: string;
  calls: string;
  input: string;
  output: string;
  /** Estimated cost in rupees, for example "₹0.42"; "₹0" for the Simulators. */
  cost: string;
}

export interface AiUsageView {
  sentence: string;
  budget: string;
  today: string;
  todayLeft: string;
  total: string;
  days: UsageDayView[];
  items: { key: string; label: string; count: string; note: string | null }[];
  itemsEmpty: string | null;
  simulated: boolean;
  simulatedNote: string;
  purposeNote: string;
  /** Tokens per purpose and model, most tokens first (CR-A01). */
  split: PurposeSplitView[];
  splitEmpty: string | null;
  costNote: string;
}

export const SIMULATED_NOTE = "Simulated: the Simulators use no paid tokens";
export const PURPOSE_NOTE = "Tokens are counted per day for the whole workspace. Tokens per purpose below splits the same days by what the AI was asked to do.";
export const SPLIT_EMPTY = `No AI calls were recorded in the last ${USAGE_DAYS} days.`;

/** "₹0.4213": rupees to at most four decimals with Indian grouping, for estimates of a few paise (CR2-R16.1). */
export const costText = (inr: number): string => {
  const v = Number.isFinite(inr) && inr > 0 ? Math.round(inr * 10_000) / 10_000 : 0;
  const [whole, frac] = v.toFixed(4).split(".");
  const cut = (frac ?? "").replace(/0+$/, "");
  return `₹${groupIndian(whole ?? "0")}${cut ? `.${cut}` : ""}`;
};

/** A configured rate in rupees: "₹0.25", "₹1,500"; a bad or negative rate reads ₹0, as aiCostInr counts it. */
const rateText = (inr: number): string => formatRate(Number.isFinite(inr) && inr > 0 ? rateE4(inr) : 0);

export function costNoteFor(rates: AiCostRates | undefined): string {
  const set = !!rates && (rates.inputPer1kInr > 0 || rates.outputPer1kInr > 0);
  return set
    ? `Estimate at ${rateText(rates.inputPer1kInr)} per 1,000 input tokens and ${rateText(rates.outputPer1kInr)} per 1,000 output tokens. Calls the Simulators answered cost nothing.`
    : "Estimate: no cost rates are set (AI_COST_PER_1K_INPUT_INR and AI_COST_PER_1K_OUTPUT_INR), so every cost reads ₹0.";
}

/** The split rows: one per purpose and model, most tokens first, then by purpose. */
export function purposeSplit(rows: readonly AiPurposeUsage[] | undefined, rates: AiCostRates | undefined): PurposeSplitView[] {
  return [...(rows ?? [])]
    .filter((r) => r.calls > 0 || r.inputTokens > 0 || r.outputTokens > 0)
    .sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens) || a.purpose.localeCompare(b.purpose) || a.model.localeCompare(b.model))
    .map((r) => ({
      key: `${r.purpose}:${r.model}`,
      label: purposeWords(r.purpose),
      model: r.model === "simulator" ? "Simulator" : r.model,
      calls: groupIndian(String(Math.max(0, Math.trunc(r.calls)))),
      input: tokensText(r.inputTokens),
      output: tokensText(r.outputTokens),
      cost: costText(aiCostInr(r.model, r.inputTokens, r.outputTokens, rates)),
    }));
}

const dayLabel = (ymd: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${ymd}T00:00:00.000Z`));

const share = (tokens: number, budget: number): string => {
  if (budget <= 0) return tokens > 0 ? "over the budget of 0" : "none used";
  const pct = Math.round((tokens / budget) * 100);
  return tokens > 0 && pct === 0 ? "under 1% of the daily budget" : `${pct}% of the daily budget`;
};

export function aiUsageView(r: AiUsageRecord, budget: number, mode: "simulator" | "live", at: Date, rates?: AiCostRates): AiUsageView {
  const w = usageWindow(at);
  const byDay = new Map<string, number>();
  for (const d of r.days) byDay.set(d.day, (byDay.get(d.day) ?? 0) + Math.max(0, d.tokens));
  const days = w.days.map((day): UsageDayView => {
    const tokens = byDay.get(day) ?? 0;
    const step = barStep(tokens, budget);
    const over = tokens > 0 && tokens >= budget;
    return {
      day,
      label: day === w.to ? `Today, ${dayLabel(day)}` : dayLabel(day),
      tokens: tokensText(tokens),
      step,
      over,
      fillClass: `usage-fill w-${step}${over ? " over" : ""}`,
      summary: `${dayLabel(day)}: ${tokensText(tokens)} tokens, ${share(tokens, budget)}`,
    };
  });
  const todayTokens = byDay.get(w.to) ?? 0;
  const total = days.reduce((n, d) => n + (byDay.get(d.day) ?? 0), 0);
  const items: AiUsageView["items"] = r.facts
    .filter((f) => f.count > 0)
    .map((f) => ({ key: f.purpose, label: purposeWords(f.purpose), count: groupIndian(String(f.count)), note: f.count === 1 ? "fact" : "facts" }));
  if (r.drafts.total > 0) {
    items.push({ key: "drafts", label: "Drafts written", count: groupIndian(String(r.drafts.total)), note: r.drafts.simulated > 0 ? `${groupIndian(String(r.drafts.simulated))} Simulated` : null });
  }
  const split = purposeSplit(r.purposes, rates);
  const sentence =
    budget <= 0
      ? "The daily AI budget is 0 tokens, so every AI call is refused until it is raised."
      : todayTokens >= budget
        ? "Today's AI budget is used up. AI calls are refused until the next day starts (UTC)."
        : `Today ${tokensText(todayTokens)} of ${tokensText(budget)} tokens are used.`;
  return {
    sentence,
    budget: tokensText(budget),
    today: tokensText(todayTokens),
    todayLeft: tokensText(Math.max(0, budget - todayTokens)),
    total: tokensText(total),
    days,
    items,
    itemsEmpty: items.length === 0 ? `Nothing was made by the AI in the last ${USAGE_DAYS} days.` : null,
    simulated: mode === "simulator",
    simulatedNote: SIMULATED_NOTE,
    purposeNote: PURPOSE_NOTE,
    split,
    splitEmpty: split.length === 0 ? SPLIT_EMPTY : null,
    costNote: costNoteFor(rates),
  };
}
