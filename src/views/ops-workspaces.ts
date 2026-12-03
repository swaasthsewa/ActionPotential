// View-model for the operator console Workspaces tab (CR-01 task 59.2; CR1-R54.6, CR1-P9). Pure.
// One row per workspace from the ops_ definer functions only (src/ops/pg-store.ts): ops_workspace_summary() for the name,
// the plan, the member count and the demo and sandbox flags; ops_usage(month) for this month's counters; ops_storage_bytes()
// for the bytes; ops_ai_usage(month start, today) for the AI cost estimate at the configured rates. None of these returns
// anything about a person (CR1-P9), so the rows hold workspace-level fields only.
// Plans arrive later (phase M): until then plan_code is NULL and the row says "Not assigned", the price "Not priced" and the
// margin "No plan". "Assign plan" and "Add service charge" are not offered yet (tasks 62.1 and 65.1).
// Non-demo workspaces come first, then demo copies, each by name. 50 rows a page (?page=N).
import { aiCostInr, type AiCostRates } from "../platform/ai-gateway/index.ts";
import { OPS_USAGE_KEYS, type OpsAiUsageRow, type OpsStorageRow, type OpsUsageKey, type OpsUsageRow, type OpsWorkspaceSummary } from "../ops/pg-store.ts";
import { costText } from "./admin-ai-usage.ts";
import { workspaceTag } from "./ops-ai-spend.ts";
import { bytesWords, countText, monthWords } from "./ops-format.ts";

export const WORKSPACES_PAGE_SIZE = 50;
const MAX_PAGE = 10_000;

/** The usage columns, in order. `members` is the Members column, from the summary. */
export const USAGE_COLUMNS: readonly { key: Exclude<OpsUsageKey, "members">; label: string }[] = [
  { key: "events", label: "Events" },
  { key: "mcp_keys", label: "MCP keys" },
  { key: "captures_month", label: "Captures this month" },
  { key: "imports_month", label: "Imports this month" },
  { key: "ai_calls_month", label: "AI calls this month" },
  { key: "ai_tokens_month", label: "AI tokens this month" },
];

export const NOT_ASSIGNED = "Not assigned";
export const NOT_PRICED = "Not priced";
export const NO_PLAN = "No plan";

export interface WorkspaceRowView {
  id: string;
  name: string;
  tag: string | null;
  plan: string;
  members: string;
  usage: Record<Exclude<OpsUsageKey, "members">, string>;
  storage: string;
  /** Estimated AI cost this month, "Rs 0.42". */
  aiCost: string;
  price: string;
  margin: string;
}

export interface WorkspacesView {
  month: string;
  rows: WorkspaceRowView[];
  empty: string | null;
  sentence: string;
  page: number;
  prevHref: string | null;
  nextHref: string | null;
  costNote: string;
}

/** ?page=N, 1 when missing or not a whole number from 1 to 10,000. */
export function parseWorkspacesPage(raw: string | undefined): number {
  if (raw === undefined || !/^\d{1,5}$/.test(raw)) return 1;
  const n = Number(raw);
  return n >= 1 && n <= MAX_PAGE ? n : 1;
}

const pageHref = (page: number): string => (page > 1 ? `/ops/workspaces?page=${page}` : "/ops/workspaces");

export interface WorkspacesInput {
  summary: readonly OpsWorkspaceSummary[];
  usage: readonly OpsUsageRow[];
  storage: readonly OpsStorageRow[];
  ai: readonly OpsAiUsageRow[];
  rates: AiCostRates;
  /** YYYY-MM (UTC). */
  month: string;
  page: number;
}

export function workspacesView(i: WorkspacesInput): WorkspacesView {
  const usage = new Map<string, Map<OpsUsageKey, number>>();
  for (const u of i.usage) {
    const m = usage.get(u.workspaceId) ?? new Map<OpsUsageKey, number>();
    m.set(u.key, (m.get(u.key) ?? 0) + u.value);
    usage.set(u.workspaceId, m);
  }
  const bytes = new Map<string, number>();
  for (const s of i.storage) bytes.set(s.workspaceId, (bytes.get(s.workspaceId) ?? 0) + s.bytes);
  const cost = new Map<string, number>();
  for (const r of i.ai) cost.set(r.workspaceId, (cost.get(r.workspaceId) ?? 0) + aiCostInr(r.model, r.inputTokens, r.outputTokens, i.rates));

  const sorted = [...i.summary].sort((a, b) => Number(a.demo) - Number(b.demo) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(sorted.length / WORKSPACES_PAGE_SIZE));
  const page = Math.min(Math.max(1, i.page), pages);
  const slice = sorted.slice((page - 1) * WORKSPACES_PAGE_SIZE, page * WORKSPACES_PAGE_SIZE);
  const rows = slice.map((w): WorkspaceRowView => {
    const u = usage.get(w.id);
    const cells = {} as Record<Exclude<OpsUsageKey, "members">, string>;
    for (const c of USAGE_COLUMNS) cells[c.key] = countText(u?.get(c.key) ?? 0);
    return {
      id: w.id,
      name: w.name,
      tag: workspaceTag(w),
      plan: w.planCode ?? NOT_ASSIGNED,
      members: countText(w.memberCount),
      usage: cells,
      storage: bytesWords(bytes.get(w.id) ?? 0),
      aiCost: costText(cost.get(w.id) ?? 0),
      // No plan has a price until plans arrive, so there is no margin to work out either.
      price: NOT_PRICED,
      margin: NO_PLAN,
    };
  });
  const demo = i.summary.filter((w) => w.demo).length;
  const total = i.summary.length;
  const sentence =
    total === 0
      ? "There are no workspaces yet."
      : `${total === 1 ? "1 workspace" : `${countText(total)} workspaces`}, of which ${demo === 1 ? "1 is a demo copy" : `${countText(demo)} are demo copies`}. Usage counts ${monthWords(i.month)} in UTC.` +
        (pages > 1 ? ` Page ${page} of ${pages}.` : "");
  return {
    month: monthWords(i.month),
    rows,
    empty: total === 0 ? "There are no workspaces yet." : null,
    sentence,
    page,
    prevHref: page > 1 ? pageHref(page - 1) : null,
    nextHref: page < pages ? pageHref(page + 1) : null,
    costNote: "AI cost is an estimate at the configured rates; calls the Simulators answered cost nothing. No workspace has a plan yet, so there is no price or margin to show.",
  };
}

/** Every usage key except members has a column (checked by the unit test, so a new key in ops_usage gets one). */
export const USAGE_KEYS_SHOWN: readonly OpsUsageKey[] = OPS_USAGE_KEYS.filter((k) => k === "members" || USAGE_COLUMNS.some((c) => c.key === k));
