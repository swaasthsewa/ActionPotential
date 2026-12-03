// View-model and owner action of the /admin Plan and usage tab (CR-01 task 65.2; CR1-R59.1, CR1-R59.2, CR1-R56.4, CR1-R56.5,
// CR1-R56.8; Addendum 16.2, 16.5). Pure: the reads are src/views/admin-plan-store.ts, the markup components/admin/plan-tab.tsx.
//   * The plan: its name, version and start date; or "No plan yet", which means no plan limit applies and only the site's daily
//     AI budget (AI_DAILY_TOKEN_BUDGET) caps AI use.
//   * Each limit the plan sets, with this month's usage as a bar and the figure in words ("41 of 50"): sun from 80% of the
//     limit, coral once it is reached (usageLevel, the same rule as the 80% notices, whose sentences the bars reuse). Under the
//     bar, what happens at the limit: hard, the action is refused, with when the count resets; soft, it goes ahead and is
//     recorded for the statement (with this month's overage when there is one). The per-minute and per-file keys have no bar.
//   * This month's service charges, at the price copied when the operator added them, and the statement estimate
//     (statementEstimate in src/ops/costing.ts: the plan's monthly price plus the month's charges), labelled "Estimate. You will
//     receive an invoice separately." and "Excluding GST."
//   * The yearly price (CR2-R16.1): no billing period is recorded for a workspace, so the statement estimate counts the
//     monthly price; where the plan has a yearly price it is shown next to it (the plan, the statement note and the choices),
//     and a plan with only a yearly price adds nothing to a month's estimate and says so.
//   * Sign-up (CR2-R16.2): the words for a demo copy follow SIGNUP_OPEN, which the page reads through signupOpen() in
//     src/web-data.ts and passes in. While it is false nothing here invites the owner to sign up; the pricing page is named.
//   * "Request a plan change": a published plan (not the Demo plan) and an optional message of up to 500 characters. One open
//     request at a time: a second is refused with fixed words until the operator closes the first. The owner's requests are
//     listed newest first, with the operator's note once closed.
// POST /api/admin/plan-requests calls planRequestAction, which answers the redirect to this tab with a fixed code.
import { statementEstimate, formatRupees, STATEMENT_GST_NOTE, STATEMENT_LABEL } from "../ops/costing.ts";
import { planPricesText } from "./ops-catalogue.ts";
import { requireOwnerPage, RoleError, type Role } from "../platform/auth/roles.ts";
import { LIMIT_KEYS, resetWhen, usageLevel, type LimitKey, type UsageLevel } from "../platform/limits/index.ts";
import type { PlanRequestStatus } from "../ops/pg-store.ts";
import type { PlanUsageRecord, PlanUsageStore } from "./admin-plan-store.ts";
import { barStep } from "./admin-ai-usage.ts";
import { dayLabel } from "./day-label.ts";
import { effectiveLimit, NOTICE_KEYS, usedSentence } from "./limit-notices.ts";
import { groupIndian } from "./money.ts";
import { LIMIT_LABELS, limitValueText } from "./pricing.ts";
import { safeTimeZone } from "./zoned-time.ts";

export const PLAN_TAB_HREF = "/admin?tab=plan";
export const MESSAGE_MAX = 500;

export const PLAN_DONE = {
  requested: "Your request was sent to the operator. The answer shows here once they close it.",
} as const;
export type PlanDoneCode = keyof typeof PLAN_DONE;

export const PLAN_ERRORS = {
  open_exists: "You already have an open plan change request. The operator answers it first; you can make another once it is closed.",
  bad_plan: "Choose one of the plans listed. Only published plans can be requested.",
  bad_message: `The message can be at most ${MESSAGE_MAX} characters.`,
  demo: "A demo copy cannot request a plan change.",
  bad_request: "That request was not complete, so nothing was sent. Try again from this page.",
  unavailable: "The request could not be saved right now, so nothing was sent. Try again in a moment.",
} as const;
export type PlanErrorCode = keyof typeof PLAN_ERRORS;

const lookup = <T extends Record<string, string>>(map: T, code: string | undefined): string | null => (code && Object.hasOwn(map, code) ? map[code as keyof T] : null);
export const planDoneText = (code: string | undefined): string | null => lookup(PLAN_DONE, code);
export const planErrorText = (code: string | undefined): string | null => lookup(PLAN_ERRORS, code);

/** What a demo copy's owner can do instead, by SIGNUP_OPEN: sign up while it is true, otherwise ask through /pricing. */
export const DEMO_NEXT = {
  open: "Sign up for your own workspace to choose a plan.",
  closed: "To use ActionPotential for your own business, ask us through the pricing page.",
} as const;

/** The demo refusal with the next step that matches SIGNUP_OPEN (CR2-R16.2). */
export const demoPlanWords = (signupOpen: boolean): string => `${PLAN_ERRORS.demo} ${signupOpen ? DEMO_NEXT.open : DEMO_NEXT.closed}`;

/** The ?error= words; "demo" carries the next step that matches SIGNUP_OPEN. */
export const planErrorWords = (code: string | undefined, signupOpen: boolean): string | null => (code === "demo" ? demoPlanWords(signupOpen) : planErrorText(code));

export const NO_PLAN_TEXT = "No plan yet";

const n = (x: number): string => groupIndian(String(Math.max(0, Math.round(x))));
const rupees = (inr: number): string => formatRupees(inr * 100);

export type BarTone = "ok" | "sun" | "coral";
const TONE: Readonly<Record<UsageLevel, BarTone>> = { ok: "ok", notice: "sun", reached: "coral" };

export interface LimitBarView {
  key: LimitKey;
  label: string;
  /** "41 of 50", shown next to the bar. */
  figure: string;
  /** The notices' sentence, for screen readers: "You have used 41 of 50 captures this month." */
  sentence: string;
  tone: BarTone;
  /** The bar's classes: the width step and the tone. */
  fillClass: string;
  mode: "hard" | "soft";
  modeLabel: string;
  /** What happens at the limit, and when the count resets. */
  atLimit: string;
  /** This month's use past a soft limit, or null. */
  overage: string | null;
}

export interface OtherLimitView {
  key: LimitKey;
  label: string;
  value: string;
  atLimit: string;
}

export interface ChargeLineView {
  name: string;
  quantity: string;
  unitPrice: string;
  amount: string;
  added: string;
}

export interface RequestRowView {
  id: string;
  plan: string;
  status: PlanRequestStatus;
  statusLabel: string;
  pill: string;
  asked: string;
  closed: string | null;
  message: string | null;
  note: string | null;
}

export interface PlanTabView {
  /** price: "₹1,500 a month or ₹15,000 a year", or "No price yet". */
  plan: { name: string; version: string; started: string; price: string } | null;
  noPlan: string | null;
  bars: LimitBarView[];
  others: OtherLimitView[];
  limitsNote: string | null;
  month: string;
  charges: ChargeLineView[];
  chargesEmpty: string | null;
  statement: { plan: string; charges: string; total: string; label: string; gstNote: string; yearlyNote: string | null };
  choices: { value: string; label: string }[];
  /** Why the form is not offered (an open request, no published plan, a demo copy), or null. */
  formClosed: string | null;
  requests: RequestRowView[];
  done: string | null;
  error: string | null;
}

const STATUS_LABELS: Readonly<Record<PlanRequestStatus, string>> = { open: "Open", done: "Done", declined: "Declined" };
const STATUS_PILLS: Readonly<Record<PlanRequestStatus, string>> = { open: "pill sun", done: "pill leaf", declined: "pill glass" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthText = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1] ?? ""} ${ym.slice(0, 4)}`.trim();
const ymd = (d: Date): string => d.toISOString().slice(0, 10);

/** The hard limit's words: what is refused at it, and when the count resets. */
function hardWords(key: LimitKey, now: Date, tz: string): string {
  const what: Partial<Record<LimitKey, string>> = {
    members: "new invites are refused",
    events_active: "new events are refused",
    captures_month: "new captures are refused",
    imports_month: "new imports are refused",
    ai_tokens_day: "AI calls are refused; everything else keeps working",
    ai_tokens_month: "AI calls are refused; everything else keeps working",
    mcp_keys: "new MCP keys are refused",
    storage_mb: "new uploads are refused",
    import_max_mb: "a larger file is refused",
    mcp_calls_minute: "further MCP requests are refused",
    api_calls_minute: "further requests are refused",
  };
  return `At the limit, ${what[key] ?? "the action is refused"}, with the reason. ${resetWhen(key, now, tz)}`;
}

const SOFT_WORDS = "Past the limit, use still goes ahead and is recorded for your statement. Nothing is refused.";

export interface PlanTabInput {
  record: PlanUsageRecord;
  /** AI_DAILY_TOKEN_BUDGET, which caps a hard ai_tokens_day value. */
  globalBudget: number;
  query: Record<string, string | undefined>;
  /** SIGNUP_OPEN, read by the page through signupOpen() in src/web-data.ts (CR2-R16.2). */
  signupOpen: boolean;
}

export const NO_PRICE_TEXT = "No price yet";
export const YEARLY_ONLY_TEXT = "Yearly price only";

/** Whole rupees as the statement shows them: ₹15,000. */
const priceOrNull = (inr: number | null | undefined): string | null => (inr === null || inr === undefined ? null : rupees(inr));

/**
 * The statement's note on the yearly price, or null when the plan has none. No billing period is recorded, so the estimate
 * counts the monthly price and the invoice says which one is paid.
 */
function yearlyNoteFor(monthlyInr: number | null, yearlyInr: number | null): string | null {
  const yearly = priceOrNull(yearlyInr);
  if (!yearly) return null;
  return monthlyInr === null
    ? `Your plan has a yearly price of ${yearly} and no monthly price, so this month's estimate counts only service charges. Your invoice shows the yearly amount.`
    : `Your plan also has a yearly price of ${yearly}. This estimate counts the monthly price; your invoice says which one you pay.`;
}

export function planTabView({ record, globalBudget, query, signupOpen }: PlanTabInput): PlanTabView {
  const tz = safeTimeZone(record.timeZone);
  const plan = record.plan;
  const bars: LimitBarView[] = [];
  const others: OtherLimitView[] = [];
  if (plan) {
    for (const key of LIMIT_KEYS) {
      const limit = effectiveLimit(plan.limits, key, globalBudget);
      if (!limit) continue;
      const atLimit = limit.mode === "hard" ? hardWords(key, record.now, tz) : SOFT_WORDS;
      if (!NOTICE_KEYS.includes(key)) {
        others.push({ key, label: LIMIT_LABELS[key].label, value: `${limitValueText(key, limit.value)}, ${limit.mode}`, atLimit });
        continue;
      }
      const used = record.levels[key] ?? 0;
      const tone = TONE[usageLevel(limit, used)];
      // usage_counters keeps the month's use past a soft limit (for every key class, see migration 0036).
      const over = limit.mode === "soft" ? (record.counters[key]?.overage ?? 0) : 0;
      bars.push({
        key,
        label: LIMIT_LABELS[key].label,
        figure: `${n(used)} of ${n(limit.value)}`,
        sentence: usedSentence(key, used, limit.value),
        tone,
        fillClass: `usage-fill w-${barStep(used, limit.value)} plan-tone-${tone}`,
        mode: limit.mode,
        modeLabel: limit.mode === "hard" ? "Hard limit" : "Soft limit",
        atLimit,
        overage: over > 0 ? `${n(over)} past the limit this month, recorded for your statement.` : null,
      });
    }
  }
  const unlimited = plan ? LIMIT_KEYS.filter((k) => !plan.limits[k]).length : 0;
  const estimate = statementEstimate(
    plan?.priceMonthlyInr ?? null,
    record.charges.map((c) => ({ code: c.code, name: c.name, kind: c.kind, priceInr: c.unitPriceInr, quantity: c.quantity, addedOn: c.addedAt })),
    record.month,
    plan?.priceYearlyInr ?? null,
  );
  const open = record.requests.some((r) => r.status === "open");
  const names = new Map(record.published.map((p) => [p.code, p.name]));
  const formClosed = record.demo
    ? demoPlanWords(signupOpen)
    : open
      ? "You have an open request. You can make another once the operator closes it."
      : record.published.length === 0
        ? "No plan is published yet, so there is nothing to choose. Contact us instead."
        : null;
  return {
    plan: plan
      ? { name: plan.name, version: `Version ${plan.version}`, started: dayLabel(ymd(plan.startedAt)), price: planPricesText(plan.priceMonthlyInr, plan.priceYearlyInr) ?? NO_PRICE_TEXT }
      : null,
    noPlan: plan
      ? null
      : `${NO_PLAN_TEXT}. No plan limit applies to this workspace: only the site's daily AI budget of ${n(globalBudget)} tokens caps AI use, and nothing else is counted against a limit.`,
    bars,
    others,
    limitsNote: plan ? (bars.length + others.length === 0 ? "This plan sets no limit." : unlimited > 0 ? "Anything not listed here is not limited by the plan." : null) : null,
    month: monthText(record.month),
    charges: estimate.charges.map((c) => ({
      name: c.name,
      quantity: n(c.quantity),
      unitPrice: formatRupees(c.unitPrice),
      amount: formatRupees(c.amount),
      added: dayLabel(c.addedOn),
    })),
    chargesEmpty: estimate.charges.length === 0 ? "No service charge was added this month." : null,
    statement: {
      plan: !plan ? NO_PLAN_TEXT : estimate.plan ? formatRupees(estimate.plan) : estimate.planYearly ? YEARLY_ONLY_TEXT : NO_PRICE_TEXT,
      charges: formatRupees(estimate.chargesTotal),
      total: formatRupees(estimate.total),
      label: STATEMENT_LABEL,
      gstNote: STATEMENT_GST_NOTE,
      yearlyNote: plan ? yearlyNoteFor(plan.priceMonthlyInr, plan.priceYearlyInr) : null,
    },
    choices: record.published.map((p) => {
      const prices = planPricesText(p.priceMonthlyInr, p.priceYearlyInr);
      return { value: p.code, label: prices ? `${p.name}, ${prices} excluding GST` : p.name };
    }),
    formClosed,
    requests: record.requests.map((r) => ({
      id: r.id,
      plan: names.get(r.requestedPlanCode) ?? r.requestedPlanCode,
      status: r.status,
      statusLabel: STATUS_LABELS[r.status],
      pill: STATUS_PILLS[r.status],
      asked: dayLabel(ymd(r.createdAt)),
      closed: r.closedAt ? dayLabel(ymd(r.closedAt)) : null,
      message: r.message,
      note: r.operatorNote,
    })),
    done: planDoneText(query.done),
    error: planErrorWords(query.error, signupOpen),
  };
}

// ─── The owner action ───

const CODE = /^[a-z][a-z0-9_]{1,31}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** The message: blank is none; otherwise trimmed, at most MESSAGE_MAX characters, line breaks kept. */
export function parseMessage(raw: string | undefined): string | null | "invalid" {
  const v = (raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (v === "") return null;
  return v.length <= MESSAGE_MAX && !CONTROL.test(v) ? v : "invalid";
}

export interface PlanRequestSession {
  workspaceId: string;
  memberId: string;
  role: Role;
}

const done = (c: PlanDoneCode): string => `${PLAN_TAB_HREF}&done=${c}`;
const fail = (c: PlanErrorCode): string => `${PLAN_TAB_HREF}&error=${c}`;

/** POST /api/admin/plan-requests: "Request a plan change". Staff are sent to /admin, which shows the owner-only refusal. */
export async function planRequestAction(store: Pick<PlanUsageStore, "request">, session: PlanRequestSession, input: { plan?: string; message?: string }): Promise<string> {
  try {
    requireOwnerPage(session.role, "/admin");
  } catch (e) {
    if (e instanceof RoleError) return "/admin";
    throw e;
  }
  const code = input.plan ?? "";
  if (!CODE.test(code)) return fail("bad_plan");
  const message = parseMessage(input.message);
  if (message === "invalid") return fail("bad_message");
  const r = await store.request(session.workspaceId, session.memberId, { code, message });
  return r.ok ? done("requested") : fail(r.code);
}
