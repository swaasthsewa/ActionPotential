// View-model for the operator console Workspaces tab (CR-01 tasks 59.2, 62.1, 64.1, 65.1; CR1-R54.6, CR1-R55.4, CR1-R57.3,
// CR1-R58.3, CR1-P9). Pure.
// One row per workspace from the ops_ definer functions only (src/ops/pg-store.ts): ops_workspace_summary() for the name, the
// plan version in use, its monthly price, the member count and the demo and sandbox flags; ops_usage(month) for this month's
// counters; ops_storage_bytes() for the bytes; ops_ai_usage(month start, today) for the AI tokens; ops_workspace_charges(month)
// for the service charges added this month. None of these returns anything about a person (CR1-P9).
// Cost, revenue and margin come from src/ops/costing.ts (monthEstimate and planRollup), the one place that maths lives, with the
// rates of the Unit costs tab (src/ops/unit-cost-rates.ts: the config's AI rates while the tab has none). Every such figure is
// labelled "Estimate" (CR1-R57.3): AWS billing is not read. The stack share is worked out over every workspace, before the
// search and the page are applied, so a filtered list shows the same figures as the full one.
// Usage cells read "41 of 50" where the workspace's plan version limits the key.
// Each row offers "Assign plan" (a published version other than the one in use) and "Add service charge" (a published charge,
// a quantity of 1 to 1000 and an optional note), posting to /api/ops/workspaces (src/ops/console-actions.ts). Demo copies get
// the Demo plan by themselves and expire within a day, so no action is offered on them.
// Go live (CR-02 W2-J5, CR2-R30.1): each row shows Sandbox mode or Live since, the four checks of goLiveChecks
// (src/ops/go-live.ts) from ops_go_live_facts(), and offers Go live (when every check passes) or Return to sandbox, each with
// a required reason, posting to /api/ops/workspaces. A demo copy offers neither: it stays in Sandbox mode.
// Non-demo workspaces come first, then demo copies, each by name. GET ?q= narrows the list to names containing the text (case
// ignored); 50 rows a page (?page=N).
import { ESTIMATE_LABEL, formatRupeesPaise, missingRateWords, monthEstimate, planRollup, type CostingWorkspace, type Money, type WorkspaceEstimate } from "../ops/costing.ts";
import type { LimitKey } from "../platform/limits/index.ts";
import { OPS_USAGE_KEYS, type OpsAiUsageRow, type OpsPlanVersion, type OpsServiceCharge, type OpsStorageRow, type OpsUsageKey, type OpsUsageRow, type OpsWorkspaceCharge, type OpsWorkspaceSummary } from "../ops/pg-store.ts";
import { CHARGE_NOTE_MAX, QUANTITY_MAX } from "../ops/console-forms.ts";
import { AI_RATE_SOURCE_WORDS, type CostingRates } from "../ops/unit-cost-rates.ts";
import { workspaceTag } from "./ops-ai-spend.ts";
import { codeText, COMMON_ERRORS, KIND_LABELS, planPricesText, rupeesText } from "./ops-catalogue.ts";
import { codesInOrder } from "./ops-plans.ts";
import { bytesWords, countText, monthWords, utcDateTime } from "./ops-format.ts";
import { checkPill, GO_LIVE_CHECK_LABELS, GO_LIVE_REASON_MAX, goLiveChecks } from "../ops/go-live.ts";
import type { OpsGoLiveFacts } from "../ops/pg-store.ts";
import type { GoLiveCheckId } from "../ops/contracts.ts";

export const WORKSPACES_PATH = "/ops/workspaces";
export const WORKSPACES_PAGE_SIZE = 50;
const MAX_PAGE = 10_000;
export const SEARCH_MAX = 60;

/** The usage columns, in order. `members` is the Members column, from the summary. */
export const USAGE_COLUMNS: readonly { key: Exclude<OpsUsageKey, "members">; label: string }[] = [
  { key: "events", label: "Events" },
  { key: "mcp_keys", label: "MCP keys" },
  { key: "captures_month", label: "Captures this month" },
  { key: "imports_month", label: "Imports this month" },
  { key: "ai_calls_month", label: "AI calls this month" },
  { key: "ai_tokens_month", label: "AI tokens this month" },
];

/** The plan limit each usage figure is compared with. "events" counts every event, not the active ones, so it has none. */
const LIMIT_OF_USAGE: Partial<Record<OpsUsageKey, LimitKey>> = {
  members: "members",
  mcp_keys: "mcp_keys",
  captures_month: "captures_month",
  imports_month: "imports_month",
  ai_tokens_month: "ai_tokens_month",
};

export const NOT_ASSIGNED = "Not assigned";
export const NOT_PRICED = "Not priced";
export const NO_PLAN = "No plan";

export const WORKSPACE_NOTICES = {
  plan_assigned: "The plan was assigned. The workspace's limits change at once, and its owner sees the plan on Admin.",
  charge_added: "The service charge was added at today's catalogue price. The owner sees it on Admin, in this month's statement estimate.",
  went_live: "The workspace is live. Its owner sees it on Admin, and the change is in the operator audit and the workspace's audit log.",
  returned_to_sandbox: "The workspace is back in Sandbox mode. Its owner sees it on Admin, and the change is in the operator audit and the workspace's audit log.",
  reset_link: "The reset link is ready. Give it to the owner yourself, after checking it is them. It works once, for 30 minutes.",
} as const;
export type WorkspaceNotice = keyof typeof WORKSPACE_NOTICES;

export const WORKSPACE_ERRORS = {
  ...COMMON_ERRORS,
  no_workspace: "That workspace no longer exists, so nothing was changed.",
  no_plan: "Choose a published plan version to assign.",
  not_published: "Only a published plan version can be assigned, so nothing was changed.",
  same_plan: "The workspace is on that plan version already, so nothing was changed.",
  no_charge: "Choose a published service charge to add.",
  bad_quantity: `The quantity must be a whole number from 1 to ${countText(QUANTITY_MAX)}.`,
  bad_note: `The note must be at most ${CHARGE_NOTE_MAX} characters.`,
  reset_email: "Enter the owner's email address like name@example.com.",
  reset_not_owner: "That email is not an owner of this workspace, so no link was made.",
  reset_demo: "A demo copy needs no reset link: its accounts sign in from the demo page. No link was made.",
  bad_search: `The search can be 1 to ${SEARCH_MAX} characters on one line. Showing every workspace instead.`,
  bad_reason: `Give a reason of 1 to ${GO_LIVE_REASON_MAX} characters. Nothing was changed.`,
  demo_copy: "A demo copy stays in Sandbox mode, so nothing was changed.",
  already_live: "The workspace is live already, so nothing was changed.",
  already_sandbox: "The workspace is in Sandbox mode already, so nothing was changed.",
  checks_open: "Not every check for going live is met, so the workspace stays in Sandbox mode. The row lists what is open.",
} as const;
export type WorkspaceError = keyof typeof WORKSPACE_ERRORS;

export const workspaceNoticeText = (code: string | undefined): string | null => codeText(WORKSPACE_NOTICES, code);
export const workspaceErrorText = (code: string | undefined): string | null => codeText(WORKSPACE_ERRORS, code);

const CONTROL = /[\u0000-\u001f\u007f]/;

/** ?q=: the trimmed search text, or null for none. Over SEARCH_MAX characters or with control characters it is refused. */
export function parseWorkspaceSearch(raw: string | undefined): { q: string | null; refused: boolean } {
  const v = (raw ?? "").trim();
  if (v === "") return { q: null, refused: false };
  return v.length <= SEARCH_MAX && !CONTROL.test(v) ? { q: v, refused: false } : { q: null, refused: true };
}

/** ?page=N, 1 when missing or not a whole number from 1 to 10,000. */
export function parseWorkspacesPage(raw: string | undefined): number {
  if (raw === undefined || !/^\d{1,5}$/.test(raw)) return 1;
  const n = Number(raw);
  return n >= 1 && n <= MAX_PAGE ? n : 1;
}

/** /ops/workspaces with the search, page and a notice or error code, each only when set. */
export function workspacesHref(p: { q?: string | null; page?: number; notice?: WorkspaceNotice; error?: WorkspaceError } = {}): string {
  const s = new URLSearchParams();
  if (p.q) s.set("q", p.q);
  if (p.page && p.page > 1) s.set("page", String(p.page));
  if (p.notice) s.set("notice", p.notice);
  if (p.error) s.set("error", p.error);
  const qs = s.toString();
  return qs ? `${WORKSPACES_PATH}?${qs}` : WORKSPACES_PATH;
}

export interface Choice {
  value: string;
  label: string;
}

export interface GoLiveCheckView {
  id: GoLiveCheckId;
  label: string;
  ok: boolean;
  words: string;
  pill: { text: string; tone: "leaf" | "coral" | "glass" };
}

/** The Go live cell of a row. */
export interface GoLiveRowView {
  live: boolean;
  /** "Sandbox mode", "Live since 3 Dec 2026, 14:05 UTC" or "Live (no date recorded)". */
  status: string;
  checks: GoLiveCheckView[];
  /** "All checks pass." or "2 checks open." */
  summary: string;
  /** Which action the row offers: Go live only when every check passes; Return to sandbox when live; none on a demo copy. */
  action: "go_live" | "return_to_sandbox" | null;
}

export interface WorkspaceRowView {
  id: string;
  name: string;
  tag: string | null;
  /** "Starter, version 2", or "Not assigned". */
  plan: string;
  /** "starter v2", or null. */
  planCode: string | null;
  members: string;
  usage: Record<Exclude<OpsUsageKey, "members">, string>;
  storage: string;
  aiCost: string;
  cost: string;
  /** "₹1,499 a month", "₹1,499 a month or ₹14,990 a year", "₹14,990 a year", or "Not priced". */
  price: string;
  revenue: string;
  margin: string;
  /** Why there is no plan revenue, or null. */
  revenueNote: string | null;
  charges: string[];
  /** Null when the facts were not read for this workspace. */
  goLive: GoLiveRowView | null;
  /** Null on a demo copy, which offers no action. */
  assignChoices: Choice[] | null;
  chargeChoices: Choice[] | null;
}

export interface RollupRowView {
  key: string;
  label: string;
  workspaces: string;
  planRevenue: string;
  chargeRevenue: string;
  revenue: string;
  cost: string;
  margin: string;
}

export interface WorkspacesView {
  month: string;
  label: typeof ESTIMATE_LABEL;
  rows: WorkspaceRowView[];
  empty: string | null;
  sentence: string;
  page: number;
  q: string | null;
  prevHref: string | null;
  nextHref: string | null;
  rollup: RollupRowView[];
  totals: { cost: string; revenue: string; margin: string };
  costNotes: string[];
  noPlanToAssign: string | null;
  noChargeToAdd: string | null;
  notice: string | null;
  error: string | null;
}

export interface WorkspacesInput {
  summary: readonly OpsWorkspaceSummary[];
  usage: readonly OpsUsageRow[];
  storage: readonly OpsStorageRow[];
  ai: readonly OpsAiUsageRow[];
  rates: CostingRates;
  charges: readonly OpsWorkspaceCharge[];
  plans: readonly OpsPlanVersion[];
  catalogue: readonly OpsServiceCharge[];
  /** ops_go_live_facts(); a workspace with no row shows no Go live cell. */
  goLive?: readonly OpsGoLiveFacts[];
  /** YYYY-MM (UTC). */
  month: string;
  page: number;
  search: { q: string | null; refused: boolean };
  query?: { notice?: string; error?: string };
}

/** Money as the console shows an estimate: rupees, with paise when there are any. */
const est = (m: Money): string => formatRupeesPaise(m.paise);

function marginText(e: Pick<WorkspaceEstimate, "margin" | "marginPercent">): string {
  return e.marginPercent === null ? est(e.margin) : `${est(e.margin)} (${e.marginPercent}%)`;
}

const REVENUE_NOTE_WORDS: Readonly<Record<NonNullable<WorkspaceEstimate["revenueNote"]>, string>> = {
  demo: "Demo copies bring no revenue.",
  no_plan: "No plan is assigned, so only service charges count.",
  not_priced: "The plan has no price, so only service charges count.",
  yearly_only: "The plan has only a yearly price. No billing period is recorded, so this month counts only service charges.",
};

/** The Go live cell from a workspace's facts (src/ops/go-live.ts is the rule). */
export function goLiveRow(f: OpsGoLiveFacts): GoLiveRowView {
  const s = goLiveChecks(f);
  const open = s.checks.filter((c) => !c.ok).length;
  const status = s.live ? (s.liveSince ? `Live since ${utcDateTime(new Date(s.liveSince))}` : "Live (no date recorded)") : f.demo ? "Sandbox mode (demo copy)" : "Sandbox mode";
  return {
    live: s.live,
    status,
    checks: s.checks.map((c) => ({ id: c.id, label: GO_LIVE_CHECK_LABELS[c.id], ok: c.ok, words: c.words, pill: checkPill(c) })),
    summary: open === 0 ? "All checks pass." : open === 1 ? "1 check open." : `${countText(open)} checks open.`,
    action: f.demo ? null : s.live ? "return_to_sandbox" : open === 0 ? "go_live" : null,
  };
}

export function workspacesView(i: WorkspacesInput): WorkspacesView {
  const goLiveOf = new Map((i.goLive ?? []).map((g) => [g.workspaceId, g]));
  const usage = new Map<string, Map<OpsUsageKey, number>>();
  for (const u of i.usage) {
    const m = usage.get(u.workspaceId) ?? new Map<OpsUsageKey, number>();
    m.set(u.key, (m.get(u.key) ?? 0) + u.value);
    usage.set(u.workspaceId, m);
  }
  const versionOf = new Map(i.plans.map((p) => [`${p.code}:${p.version}`, p]));
  const order = codesInOrder(i.plans);

  const costing: CostingWorkspace[] = i.summary.map((w) => {
    const v = w.planCode !== null && w.planVersion !== null ? versionOf.get(`${w.planCode}:${w.planVersion}`) : undefined;
    return {
      id: w.id,
      name: w.name,
      demo: w.demo,
      createdAt: w.createdAt,
      plan:
        w.planCode !== null && w.planVersion !== null
          ? { code: w.planCode, version: w.planVersion, name: v?.name ?? w.planCode, priceMonthlyInr: w.priceMonthlyInr, priceYearlyInr: v?.priceYearlyInr ?? null, displayOrder: v?.displayOrder ?? order.length }
          : null,
    };
  });
  const estimate = monthEstimate({
    month: i.month,
    workspaces: costing,
    aiUsage: i.ai,
    storage: i.storage,
    rates: i.rates.rates,
    charges: i.charges.map((c) => ({ workspaceId: c.workspaceId, code: c.code, name: c.name, kind: c.kind, priceInr: c.unitPriceInr, quantity: c.quantity, addedOn: c.addedAt })),
  });
  const byId = new Map(estimate.workspaces.map((e) => [e.workspaceId, e]));

  const published = i.plans
    .filter((p) => p.state === "published")
    .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code) || b.version - a.version);
  const chargeChoices: Choice[] = i.catalogue
    .filter((c) => c.state === "published" && c.priceInr !== null)
    .map((c) => ({ value: c.code, label: `${c.name} (${KIND_LABELS[c.kind].toLowerCase()}, ${rupeesText(c.priceInr ?? 0)} excluding GST)` }));

  const needle = i.search.q?.toLowerCase() ?? null;
  const sorted = [...i.summary]
    .filter((w) => needle === null || w.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(a.demo) - Number(b.demo) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(sorted.length / WORKSPACES_PAGE_SIZE));
  const page = Math.min(Math.max(1, i.page), pages);
  const slice = sorted.slice((page - 1) * WORKSPACES_PAGE_SIZE, page * WORKSPACES_PAGE_SIZE);

  const rows = slice.map((w): WorkspaceRowView => {
    const u = usage.get(w.id);
    const version = w.planCode !== null && w.planVersion !== null ? versionOf.get(`${w.planCode}:${w.planVersion}`) : undefined;
    const ofLimit = (key: OpsUsageKey, value: number): string => {
      const lk = LIMIT_OF_USAGE[key];
      const l = lk ? version?.limits[lk] : undefined;
      return l ? `${countText(value)} of ${countText(l.value)}` : countText(value);
    };
    const cells = {} as Record<Exclude<OpsUsageKey, "members">, string>;
    for (const c of USAGE_COLUMNS) cells[c.key] = ofLimit(c.key, u?.get(c.key) ?? 0);
    const e = byId.get(w.id);
    const ai = e?.lines.find((l) => l.key === "ai")?.cost;
    return {
      id: w.id,
      name: w.name,
      tag: workspaceTag(w),
      plan: w.planCode === null ? NOT_ASSIGNED : version ? `${version.name}, version ${version.version}` : `${w.planCode}, version ${w.planVersion}`,
      planCode: w.planCode === null ? null : `${w.planCode} v${w.planVersion}`,
      members: ofLimit("members", w.memberCount),
      usage: cells,
      storage: bytesWords(e?.storageBytes ?? 0),
      aiCost: ai ? est(ai) : "₹0",
      cost: e ? est(e.cost) : "₹0",
      // The yearly price is the version's: a published version's prices cannot change (migration 0036), so it is the one copied.
      price: planPricesText(w.priceMonthlyInr, version?.priceYearlyInr) ?? NOT_PRICED,
      revenue: e ? est(e.revenue) : "₹0",
      margin: e ? marginText(e) : "₹0",
      revenueNote: e?.revenueNote ? REVENUE_NOTE_WORDS[e.revenueNote] : null,
      charges: (e?.charges ?? []).map((c) => `${c.name} × ${c.quantity}: ${est(c.amount)}`),
      assignChoices: w.demo
        ? null
        : published
            .filter((p) => !(p.code === w.planCode && p.version === w.planVersion))
            .map((p) => ({ value: p.id, label: `${p.name}, version ${p.version} (${planPricesText(p.priceMonthlyInr, p.priceYearlyInr) ?? "no price"})` })),
      chargeChoices: w.demo ? null : chargeChoices,
      goLive: (() => {
        const g = goLiveOf.get(w.id);
        return g ? goLiveRow(g) : null;
      })(),
    };
  });

  const rollup = planRollup(estimate.workspaces).map((r) => ({
    key: `${r.group}:${r.key}`,
    label: r.group === "no_plan" ? NO_PLAN : r.label,
    workspaces: countText(r.workspaceCount) + (r.unpricedCount > 0 ? `, ${countText(r.unpricedCount)} with no price` : ""),
    planRevenue: est(r.planRevenue),
    chargeRevenue: est(r.chargeRevenue),
    revenue: est(r.revenue),
    cost: est(r.cost),
    margin: marginText(r),
  }));

  const demo = i.summary.filter((w) => w.demo).length;
  const total = i.summary.length;
  const shown = sorted.length;
  const base =
    total === 0
      ? "There are no workspaces yet."
      : `${total === 1 ? "1 workspace" : `${countText(total)} workspaces`}, of which ${demo === 1 ? "1 is a demo copy" : `${countText(demo)} are demo copies`}. Usage and estimates count ${monthWords(i.month)} in UTC.`;
  const searched = i.search.q !== null && total > 0 ? ` ${shown === 1 ? "1 workspace matches" : `${countText(shown)} workspaces match`} the search.` : "";
  const notes = [
    `Every cost, revenue and margin figure is an ${ESTIMATE_LABEL.toLowerCase()}: AWS billing is not read. Revenue is the plan's monthly price plus this month's service charges, excluding GST. No billing period is recorded for a workspace, so a yearly price is shown but not counted in a month.`,
    AI_RATE_SOURCE_WORDS[i.rates.aiSource],
    "AI calls the Simulators answered cost nothing. The fixed monthly cost of the stack is shared among the workspaces that are not demo copies.",
    ...estimate.missing.map(missingRateWords),
  ];
  return {
    month: monthWords(i.month),
    label: ESTIMATE_LABEL,
    rows,
    empty: total === 0 ? "There are no workspaces yet." : shown === 0 ? "No workspace name contains that text." : null,
    sentence: base + searched + (pages > 1 ? ` Page ${page} of ${pages}.` : ""),
    page,
    q: i.search.q,
    prevHref: page > 1 ? workspacesHref({ q: i.search.q, page: page - 1 }) : null,
    nextHref: page < pages ? workspacesHref({ q: i.search.q, page: page + 1 }) : null,
    rollup,
    totals: { cost: est(estimate.totals.cost), revenue: est(estimate.totals.revenue), margin: marginText(estimate.totals) },
    costNotes: notes,
    noPlanToAssign: published.length === 0 ? "No plan version is published yet, so there is none to assign. Publish one on the Plans and pricing tab." : null,
    noChargeToAdd: chargeChoices.length === 0 ? "No service charge is published yet, so there is none to add. Publish one on the Service charges tab." : null,
    notice: workspaceNoticeText(i.query?.notice),
    error: i.search.refused ? WORKSPACE_ERRORS.bad_search : workspaceErrorText(i.query?.error),
  };
}

/** Every usage key except members has a column (checked by the unit test, so a new key in ops_usage gets one). */
export const USAGE_KEYS_SHOWN: readonly OpsUsageKey[] = OPS_USAGE_KEYS.filter((k) => k === "members" || USAGE_COLUMNS.some((c) => c.key === k));
