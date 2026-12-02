// View-model for the operator console AI spend tab (CR-01 task 59.1; CR1-R54.3). Pure.
// Input: ops_ai_usage(from, to) through src/ops/pg-store.ts (per workspace, UTC day, purpose and model: provider-reported
// input and output tokens and calls), the workspace names from ops_workspace_summary(), the cost rates of the config
// (aiCostRates: AI_COST_PER_1K_INPUT_INR and AI_COST_PER_1K_OUTPUT_INR) and the daily ceiling AI_DAILY_TOKEN_BUDGET, which
// the AI Gateway applies to each workspace per UTC day.
// Every cost is an estimate (aiCostInr: the Simulators cost nothing) and is labelled so.
// The window is GET ?from=YYYY-MM-DD&to=YYYY-MM-DD in UTC days, both included. The default is the last 30 days up to today.
// A value that is not a real day, a reversed range, a To day after today or a window over 366 days is refused with one fixed
// message (nothing from the URL is shown) and the default window is shown instead.
import { aiCostInr, type AiCostRates } from "../platform/ai-gateway/index.ts";
import type { OpsAiUsageRow, OpsWorkspaceSummary } from "../ops/pg-store.ts";
import { costNoteFor, costText, purposeWords, tokensText } from "./admin-ai-usage.ts";
import { addDays, countText, daysFrom, isRealDay, utcDay, utcDayWords } from "./ops-format.ts";

export const DEFAULT_DAYS = 30;
/** The longest window: a leap year. ops_ai_usage itself allows 367 days. */
export const MAX_DAYS = 366;

export type AiSpendError = "bad_day" | "order" | "future" | "too_long";

export const AI_SPEND_ERRORS: Readonly<Record<AiSpendError, string>> = {
  bad_day: `The From and To days must be real days written as YYYY-MM-DD. Showing the last ${DEFAULT_DAYS} days instead.`,
  order: `The From day must be on or before the To day. Showing the last ${DEFAULT_DAYS} days instead.`,
  future: `The To day cannot be after today in UTC. Showing the last ${DEFAULT_DAYS} days instead.`,
  too_long: `The window can be at most ${MAX_DAYS} days. Showing the last ${DEFAULT_DAYS} days instead.`,
};

export interface AiSpendWindow {
  from: string;
  to: string;
  /** True when the window is the default one (no query, or a refused one). */
  isDefault: boolean;
  error: AiSpendError | null;
}

const LONGEST_VALUE = 10;

/** Reads ?from and ?to. One side alone keeps the default for the other: To is today, From is 29 days before To. */
export function parseAiSpendWindow(q: Record<string, string | undefined>, now: Date): AiSpendWindow {
  const today = utcDay(now);
  const fallback: AiSpendWindow = { from: addDays(today, -(DEFAULT_DAYS - 1)), to: today, isDefault: true, error: null };
  const rawFrom = q.from === undefined || q.from === "" ? undefined : q.from;
  const rawTo = q.to === undefined || q.to === "" ? undefined : q.to;
  if (rawFrom === undefined && rawTo === undefined) return fallback;
  const refuse = (error: AiSpendError): AiSpendWindow => ({ ...fallback, error });
  if ((rawFrom !== undefined && (rawFrom.length > LONGEST_VALUE || !isRealDay(rawFrom))) || (rawTo !== undefined && (rawTo.length > LONGEST_VALUE || !isRealDay(rawTo)))) {
    return refuse("bad_day");
  }
  const to = rawTo ?? today;
  const from = rawFrom ?? addDays(to, -(DEFAULT_DAYS - 1));
  if (to > today) return refuse("future");
  if (from > to) return refuse("order");
  if (daysFrom(from, to) + 1 > MAX_DAYS) return refuse("too_long");
  return { from, to, isDefault: false, error: null };
}

interface Sum {
  input: number;
  output: number;
  calls: number;
  cost: number;
}
const zero = (): Sum => ({ input: 0, output: 0, calls: 0, cost: 0 });
const add = (s: Sum, r: OpsAiUsageRow, rates: AiCostRates): void => {
  s.input += Math.max(0, r.inputTokens);
  s.output += Math.max(0, r.outputTokens);
  s.calls += Math.max(0, r.calls);
  s.cost += aiCostInr(r.model, r.inputTokens, r.outputTokens, rates);
};

export interface SpendCells {
  calls: string;
  input: string;
  output: string;
  tokens: string;
  /** Estimated cost, "Rs 0.42". */
  cost: string;
}
const cells = (s: Sum): SpendCells => ({
  calls: countText(s.calls),
  input: tokensText(s.input),
  output: tokensText(s.output),
  tokens: tokensText(s.input + s.output),
  cost: costText(s.cost),
});

export interface DayRow extends SpendCells {
  day: string;
  label: string;
}
export interface PurposeRow extends SpendCells {
  key: string;
  purpose: string;
  model: string;
}
export interface WorkspaceRow extends SpendCells {
  id: string;
  name: string;
  /** "Demo copy" or "Sandbox", or null. */
  tag: string | null;
  /** The most tokens on one UTC day, and its share of the daily ceiling. */
  busiestDay: string;
  /** True when the busiest day reached the ceiling. */
  atCeiling: boolean;
}

export interface AiSpendView {
  window: AiSpendWindow;
  windowText: string;
  error: string | null;
  totals: SpendCells;
  ceiling: string;
  ceilingNote: string;
  byDay: DayRow[];
  byPurpose: PurposeRow[];
  byWorkspace: WorkspaceRow[];
  empty: string | null;
  costNote: string;
}

const modelWords = (m: string): string => (m === "simulator" ? "Simulator" : m);

export function workspaceTag(w: Pick<OpsWorkspaceSummary, "demo" | "sandbox"> | undefined): string | null {
  if (!w) return null;
  return w.demo ? "Demo copy" : w.sandbox ? "Sandbox" : null;
}

const ceilingShare = (tokens: number, ceiling: number): string => {
  if (ceiling <= 0) return "the ceiling is 0";
  const pct = Math.round((tokens / ceiling) * 100);
  return tokens > 0 && pct === 0 ? "under 1% of the ceiling" : `${pct}% of the ceiling`;
};

export function aiSpendView(
  rows: readonly OpsAiUsageRow[],
  workspaces: readonly OpsWorkspaceSummary[],
  window: AiSpendWindow,
  rates: AiCostRates,
  ceiling: number,
): AiSpendView {
  const total = zero();
  const days = new Map<string, Sum>();
  const purposes = new Map<string, Sum & { purpose: string; model: string }>();
  const perWs = new Map<string, { sum: Sum; daily: Map<string, number> }>();
  for (const r of rows) {
    add(total, r, rates);
    const d = days.get(r.day) ?? zero();
    add(d, r, rates);
    days.set(r.day, d);
    const pk = `${r.purpose}\u0000${r.model}`;
    const p = purposes.get(pk) ?? { ...zero(), purpose: r.purpose, model: r.model };
    add(p, r, rates);
    purposes.set(pk, p);
    const w = perWs.get(r.workspaceId) ?? { sum: zero(), daily: new Map<string, number>() };
    add(w.sum, r, rates);
    w.daily.set(r.day, (w.daily.get(r.day) ?? 0) + Math.max(0, r.inputTokens) + Math.max(0, r.outputTokens));
    perWs.set(r.workspaceId, w);
  }
  const names = new Map(workspaces.map((w) => [w.id, w]));
  const byDay = [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([day, s]) => ({ day, label: utcDayWords(day), ...cells(s) }));
  const byPurpose = [...purposes.entries()]
    .sort((a, b) => b[1].input + b[1].output - (a[1].input + a[1].output) || a[1].purpose.localeCompare(b[1].purpose) || a[1].model.localeCompare(b[1].model))
    .map(([key, s]) => ({ key, purpose: purposeWords(s.purpose), model: modelWords(s.model), ...cells(s) }));
  const byWorkspace = [...perWs.entries()]
    .map(([id, w]) => {
      const busiest = Math.max(0, ...w.daily.values());
      const ws = names.get(id);
      return { id, ws, w, busiest };
    })
    .sort((a, b) => b.w.sum.input + b.w.sum.output - (a.w.sum.input + a.w.sum.output) || (a.ws?.name ?? "").localeCompare(b.ws?.name ?? "") || a.id.localeCompare(b.id))
    .map(({ id, ws, w, busiest }) => ({
      id,
      name: ws?.name ?? "A workspace that no longer exists",
      tag: workspaceTag(ws),
      busiestDay: `${tokensText(busiest)} tokens, ${ceilingShare(busiest, ceiling)}`,
      atCeiling: ceiling > 0 ? busiest >= ceiling : busiest > 0,
      ...cells(w.sum),
    }));
  const windowText = window.from === window.to ? utcDayWords(window.from) : `${utcDayWords(window.from)} to ${utcDayWords(window.to)}`;
  return {
    window,
    windowText,
    error: window.error ? AI_SPEND_ERRORS[window.error] : null,
    totals: cells(total),
    ceiling: tokensText(ceiling),
    ceilingNote: `The AI Gateway stops a workspace's AI calls for the rest of a UTC day once it has used ${tokensText(ceiling)} tokens that day (AI_DAILY_TOKEN_BUDGET).`,
    byDay,
    byPurpose,
    byWorkspace,
    empty: rows.length === 0 ? `No AI calls were recorded ${window.from === window.to ? "on" : "from"} ${windowText}.` : null,
    costNote: costNoteFor(rates),
  };
}
