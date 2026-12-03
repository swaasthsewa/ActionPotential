// Contract: a typed AI budget refusal (CR2-R2.9, CR2-R16.3, CR2-R10.3). Implemented by zone ZJ (budget-store.ts returns it from
// reserve()); read by ZC (the Revival page's words) and ZB. W1-J3 changes reserve() to answer `true | BudgetRefusal`; the
// Gateway's check of that answer in ai-gateway/index.ts is a request to Z0 in the same wave.

export const BUDGET_LIMITS = ["daily", "plan_day", "plan_month"] as const;
/** daily: AI_DAILY_TOKEN_BUDGET; plan_day and plan_month: the workspace plan's ai_tokens_day and ai_tokens_month. */
export type BudgetLimit = (typeof BUDGET_LIMITS)[number];

export interface BudgetRefusal {
  kind: "budget_refusal";
  limit: BudgetLimit;
  /** When the count resets (UTC midnight for a day limit, the first of next month for the month limit). */
  resetsAt: Date;
}

export type ReserveAnswer = true | BudgetRefusal;

export function isBudgetRefusal(x: unknown): x is BudgetRefusal {
  return typeof x === "object" && x !== null && (x as { kind?: unknown }).kind === "budget_refusal";
}

/** The plain sentence for a refusal; `resetOn` is the reset date already written for the reader (for example "4 December"). */
export function budgetRefusalWords(r: Pick<BudgetRefusal, "limit">, resetOn: string): string {
  switch (r.limit) {
    case "daily":
      return `Today's AI budget for this site is used up. It resets on ${resetOn}.`;
    case "plan_day":
      return `Your plan's AI tokens for today are used up. They reset on ${resetOn}.`;
    case "plan_month":
      return `Your plan's AI tokens for this month are used up. They reset on ${resetOn}.`;
  }
}
