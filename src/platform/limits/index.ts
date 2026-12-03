// Plan limits, the pure core (CR-01 task 63.1; CR1-R56.1, CR1-R56.4 to CR1-R56.8, CR1-P10; Addendum 16.5, 16.12).
// What a plan limits, how each key is counted and when it resets, the decision for one action (allow, allow with a soft
// overage, or refuse at a hard limit), the 80% notice, the refusal text, and the routes no limit may ever block.
// The Postgres side (the workspace's plan, usage_counters, the atomic check-and-count) is ./pg-store.ts.
//
// Key classes. Each limit key is counted one way (KEY_CLASS):
//   month       captures_month, imports_month, ai_tokens_month: counted in usage_counters per UTC month, reset at 00:00 UTC on
//               the first of the next month.
//   day         ai_tokens_day: the AI Gateway's daily budget (ai_usage), reset at the next 00:00 UTC. Its cap is the plan value,
//               capped again by AI_DAILY_TOKEN_BUDGET (dailyTokenCap; CR1-R56.3, CR1-R56.8).
//   minute      mcp_calls_minute, api_calls_minute: the per-process limiters of the MCP_Server and the route helpers, reset
//               within the next minute. Never stored.
//   standing    members, events_active, mcp_keys, storage_mb: what the workspace holds now, counted from its rows. They never
//               reset by themselves.
//   per_action  import_max_mb: the size of one import, so nothing accumulates and nothing resets.
// A workspace with no plan, or a plan that does not list a key, is not limited on that key (limitFor returns null).
import { groupIndian } from "../../views/money.ts";
import { safeTimeZone } from "../../views/zoned-time.ts";

/** The eleven limit keys of CR1-R56.1, in the order of the requirement (the plan_limits check of migration 0029). */
export const LIMIT_KEYS = [
  "members",
  "events_active",
  "captures_month",
  "imports_month",
  "import_max_mb",
  "ai_tokens_day",
  "ai_tokens_month",
  "mcp_keys",
  "mcp_calls_minute",
  "api_calls_minute",
  "storage_mb",
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/** hard: the action is refused at the limit. soft: it goes ahead and the overage is recorded (CR1-R56.5). */
export const LIMIT_MODES = ["hard", "soft"] as const;
export type LimitMode = (typeof LIMIT_MODES)[number];

export interface Limit {
  value: number;
  mode: LimitMode;
}

/** A plan version's limits by key, as published_plans.limits and workspace_plans.limits hold them. */
export type PlanLimits = Partial<Record<LimitKey, Limit>>;

export type KeyClass = "month" | "day" | "minute" | "standing" | "per_action";

export const KEY_CLASS: Readonly<Record<LimitKey, KeyClass>> = {
  members: "standing",
  events_active: "standing",
  captures_month: "month",
  imports_month: "month",
  import_max_mb: "per_action",
  ai_tokens_day: "day",
  ai_tokens_month: "month",
  mcp_keys: "standing",
  mcp_calls_minute: "minute",
  api_calls_minute: "minute",
  storage_mb: "standing",
};

/** The keys whose count is kept in usage_counters and incremented with the action (CR1-R56.2, CR1-P11). */
export const COUNTED_KEYS: readonly LimitKey[] = LIMIT_KEYS.filter((k) => KEY_CLASS[k] === "month");

export const isLimitKey = (k: unknown): k is LimitKey => typeof k === "string" && (LIMIT_KEYS as readonly string[]).includes(k);
export const isLimitMode = (m: unknown): m is LimitMode => m === "hard" || m === "soft";
export const keyClass = (key: LimitKey): KeyClass => KEY_CLASS[key];

/**
 * Reads a limits object ({ key: { value, mode } }) from the database. Unknown keys and malformed entries are dropped, so a bad
 * row never breaks a check; a dropped key is then not limited.
 */
export function parsePlanLimits(v: unknown): PlanLimits {
  const out: PlanLimits = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [key, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!isLimitKey(key) || !raw || typeof raw !== "object") continue;
    const { value, mode } = raw as { value?: unknown; mode?: unknown };
    const n = typeof value === "string" ? Number(value) : value;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0 || !isLimitMode(mode)) continue;
    out[key] = { value: n, mode };
  }
  return out;
}

/** The plan's limit for a key, or null when the workspace has no plan or the plan does not limit the key. */
export function limitFor(limits: PlanLimits | null | undefined, key: LimitKey): Limit | null {
  return limits?.[key] ?? null;
}

// ─── The decision for one action ───

export type LimitOutcome = "allow" | "allow_with_overage" | "refuse";

export interface LimitCheck {
  outcome: LimitOutcome;
  /** The limit's value, or null when the key is not limited. */
  limit: number | null;
  mode: LimitMode | null;
  /** The count before the action. */
  used: number;
  adding: number;
  /** used + adding: the count after the action, if it goes ahead. */
  after: number;
  /** How much of this action is past a soft limit; 0 unless the outcome is allow_with_overage. */
  overage: number;
}

const amount = (n: number, what: string): number => {
  if (!Number.isFinite(n) || n < 0) throw new RangeError(`${what} must be a number of 0 or more`);
  return n;
};

/**
 * One action against one limit (CR1-R56.5). It goes ahead while used + adding stays within the value. Past it, a hard limit
 * refuses and a soft limit allows and reports the overage. Adding nothing is always allowed.
 */
export function check(input: { limit: Limit | null; used: number; adding: number }): LimitCheck {
  const used = amount(input.used, "used");
  const adding = amount(input.adding, "adding");
  const after = used + adding;
  const base = { used, adding, after, limit: input.limit?.value ?? null, mode: input.limit?.mode ?? null };
  if (!input.limit || adding === 0 || after <= input.limit.value) return { ...base, outcome: "allow", overage: 0 };
  if (input.limit.mode === "hard") return { ...base, outcome: "refuse", overage: 0 };
  return { ...base, outcome: "allow_with_overage", overage: after - Math.max(used, input.limit.value) };
}

// ─── The 80% notice (CR1-R56.4) ───

export const NOTICE_RATIO = 0.8;

/** ok below 80% of the limit, notice from 80% (sun), reached at or past the limit (coral). A key with no limit is ok. */
export type UsageLevel = "ok" | "notice" | "reached";

export function usageLevel(limit: Limit | null, used: number): UsageLevel {
  if (!limit) return "ok";
  if (used >= limit.value) return "reached";
  return used >= limit.value * NOTICE_RATIO ? "notice" : "ok";
}

/** Whether Today and /admin show the notice. Demo copies never do, so the judged screens stay clean (CR1-R56.8). */
export function showsNotice(level: UsageLevel, opts: { demo: boolean }): boolean {
  return level !== "ok" && !opts.demo;
}

// ─── Periods ───

/** The UTC month of an instant, "YYYY-MM". */
export function monthOf(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** The first day of the UTC month of an instant, "YYYY-MM-01" (usage_counters.month). */
export function monthStart(now: Date): string {
  return `${monthOf(now)}-01`;
}

/**
 * When the count of a key next resets: month keys at 00:00 UTC on the first of the next month, the day key at the next 00:00
 * UTC, minute keys at the start of the next minute. Standing and per-action keys never reset (null).
 */
export function resetAt(key: LimitKey, now: Date): Date | null {
  const t = now.getTime();
  if (Number.isNaN(t)) throw new RangeError("now must be a valid date");
  switch (KEY_CLASS[key]) {
    case "month":
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    case "day":
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    case "minute":
      return new Date(Math.floor(t / 60_000) * 60_000 + 60_000);
    default:
      return null;
  }
}

/**
 * The AI Gateway's daily cap (CR1-R56.3, CR1-R56.8): a hard ai_tokens_day value capped by the global AI_DAILY_TOKEN_BUDGET.
 * A soft value or no value leaves the global budget as the only cap.
 */
export function dailyTokenCap(limits: PlanLimits | null | undefined, globalBudget: number): number {
  const l = limitFor(limits, "ai_tokens_day");
  return l && l.mode === "hard" ? Math.min(l.value, globalBudget) : globalBudget;
}

// ─── The refusal text (CR1-R56.5) ───

export interface Refusal {
  /** Why the action was refused, with the numbers. */
  why: string;
  /** When the count resets, or why it does not. */
  when: string;
  /** What the person can do. */
  what: string;
  /** The three sentences together. */
  text: string;
}

export interface RefusalInput {
  key: LimitKey;
  /** The limit's value. */
  limit: number;
  /** The count before the action (for import_max_mb, unused). */
  used: number;
  /** What the action would add (for import_max_mb, the file's size in MB). */
  adding: number;
  now: Date;
  /** The workspace's time zone for the reset time; an unknown name falls back to UTC. Default UTC. */
  timeZone?: string;
  /** False for staff, who cannot open Admin: they are told to ask the owner. Default true. */
  owner?: boolean;
}

const n = (x: number): string => groupIndian(String(Math.max(0, Math.round(x))));
const plural = (x: number, one: string, many: string): string => `${n(x)} ${x === 1 ? one : many}`;
const monthName = (d: Date): string => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long" }).format(d);

function zoneLabel(tz: string): string {
  if (tz === "UTC") return " UTC";
  return tz === "Asia/Kolkata" ? " IST" : "";
}

/** When the count of a key resets, as one sentence in the workspace's time zone (the refusal and the 80% notice). */
export function resetWhen(key: LimitKey, now: Date, tz: string): string {
  const at = resetAt(key, now);
  switch (KEY_CLASS[key]) {
    case "month":
      return `The count resets on ${new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "long" }).format(at ?? now)}.`;
    case "day": {
      const d = at ?? now;
      const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
      const day = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "long" }).format(d);
      return `The count resets at ${time}${zoneLabel(tz)} on ${day}.`;
    }
    case "minute":
      return "The count resets within a minute.";
    case "per_action":
      return "This limit is for each file, so it does not reset.";
    default:
      return "This limit counts what the workspace holds now, so it does not reset by itself.";
  }
}

/**
 * The refusal at a hard limit: why, when the count resets and what to do (CR1-R56.5, Addendum 16.5). Plain English, no
 * exclamation marks. For example: "This workspace has used its 5 imports for December. The count resets on 1 January. To
 * import more before then, ask for a plan change on Admin."
 */
export function refusalText(input: RefusalInput): Refusal {
  const tz = safeTimeZone(input.timeZone ?? "UTC");
  const owner = input.owner !== false;
  const change = owner ? "ask for a plan change on Admin" : "ask the workspace owner to request a plan change";
  const month = monthName(input.now);
  const limit = input.limit;
  const held = Math.max(input.used, limit);
  // A count already at its limit "has used" it; an action that would cross it (a large AI call) "would take" it past.
  const counted = (what: string, period: string): string =>
    input.used >= limit ? `This workspace has used its ${what} for ${period}.` : `This would take the workspace past its ${what} for ${period}.`;
  let why: string;
  let what: string;
  switch (input.key) {
    case "members":
      why = `This workspace has ${plural(held, "member", "members")}, counting open invites, and its plan allows ${n(limit)}.`;
      what = owner ? "Remove a member or revoke an open invite, or ask for a plan change on Admin." : `To add someone, ${change}.`;
      break;
    case "events_active":
      why = `This workspace has ${plural(held, "active event", "active events")}, and its plan allows ${n(limit)}.`;
      what = `An event stops counting once its end date has passed. To add one sooner, ${change}.`;
      break;
    case "captures_month":
      why = counted(plural(limit, "capture", "captures"), month);
      what = `To capture more before then, ${change}.`;
      break;
    case "imports_month":
      why = counted(plural(limit, "import", "imports"), month);
      what = `To import more before then, ${change}.`;
      break;
    case "import_max_mb":
      why = `This file is ${n(Math.ceil(input.adding))} MB, and the plan takes files of up to ${n(limit)} MB in one import.`;
      what = `Split the export into smaller files, or ${change}.`;
      break;
    case "ai_tokens_day":
      why = counted(plural(limit, "AI token", "AI tokens"), "today");
      what = `Everything that does not need the AI keeps working. To use more AI before then, ${change}.`;
      break;
    case "ai_tokens_month":
      why = counted(plural(limit, "AI token", "AI tokens"), month);
      what = `Everything that does not need the AI keeps working. To use more AI before then, ${change}.`;
      break;
    case "mcp_keys":
      why = `This workspace has ${plural(held, "MCP key", "MCP keys")}, and its plan allows ${n(limit)}.`;
      what = owner ? "Revoke a key you no longer use on Admin, or ask for a plan change there." : `To add a key, ${change}.`;
      break;
    case "mcp_calls_minute":
      why = `This MCP key has made ${plural(limit, "call", "calls")} in the last minute, the most the plan allows.`;
      what = `Wait a minute and try again. If your client needs more, ${change}.`;
      break;
    case "api_calls_minute":
      why = `This workspace has made ${plural(limit, "request", "requests")} in the last minute, the most its plan allows.`;
      what = `Wait a minute and try again. If your team needs more, ${change}.`;
      break;
    case "storage_mb":
      why = `This workspace stores ${n(held)} MB, and its plan allows ${n(limit)} MB.`;
      what = `To store more, ${change}.`;
      break;
  }
  const when = resetWhen(input.key, input.now, tz);
  return { why, when, what, text: `${why} ${when} ${what}` };
}

// ─── Never limited (CR1-R56.6, CR1-P10) ───

export interface NeverLimitedRoute {
  /** The route as Next.js names it. */
  path: string;
  /** The file that serves it. */
  file: string;
  what: string;
}

/**
 * The routes no plan limit may block (CR1-R56.6, CR1-P10, Addendum 16.5): a person's rights and the safety checks do not depend
 * on a business's plan. None of these files may import this module or call a limit check; tests/unit/limits.test.ts reads them.
 * The visitor form over the capture limit is stored and counted, never refused.
 */
export const NEVER_LIMITED_ROUTES: readonly NeverLimitedRoute[] = [
  { path: "/c/r/[receiptToken]", file: "app/c/r/[receiptToken]/page.tsx", what: "the receipt page" },
  { path: "/api/c/r/[receiptToken]", file: "app/api/c/r/[receiptToken]/route.ts", what: "withdrawal from the receipt link" },
  { path: "/api/c/r/[receiptToken]/export", file: "app/api/c/r/[receiptToken]/export/route.ts", what: "the person's own export" },
  { path: "/api/c/r/[receiptToken]/erase", file: "app/api/c/r/[receiptToken]/erase/route.ts", what: "the person's erasure request" },
  { path: "/api/people/[id]/export", file: "app/api/people/[id]/export/route.ts", what: "the owner's export of a person" },
  { path: "/api/consent/export", file: "app/api/consent/export/route.ts", what: "the ledger export" },
  { path: "/api/erasure/[id]/complete", file: "app/api/erasure/[id]/complete/route.ts", what: "completing an erasure" },
  { path: "/c/e/[eventToken]", file: "app/c/e/[eventToken]/page.tsx", what: "the visitor consent form" },
  { path: "/api/c/e/[eventToken]", file: "app/api/c/e/[eventToken]/route.ts", what: "the visitor consent form submit" },
  { path: "/c/g/[token]", file: "app/c/g/[token]/page.tsx", what: "the guardian's consent page" },
  { path: "/api/c/g/[token]", file: "app/api/c/g/[token]/route.ts", what: "the guardian's consent submit" },
  { path: "/api/consent/verify", file: "app/api/consent/verify/route.ts", what: "the ledger export check" },
];

const routePattern = (path: string): RegExp => new RegExp(`^${path.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(/\[[^\]/]+\]/g, "[^/]+")}/?$`);
const NEVER_LIMITED_PATTERNS: readonly RegExp[] = NEVER_LIMITED_ROUTES.map((r) => routePattern(r.path));

/** True when a request path is one of NEVER_LIMITED_ROUTES (a dynamic segment matches one path segment). */
export function isNeverLimitedPath(path: string): boolean {
  return NEVER_LIMITED_PATTERNS.some((p) => p.test(path));
}

/** The Consent_Gate is not a route: it decides every draft, and no limit takes part in that decision. */
export const NEVER_LIMITED_MODULES: readonly { file: string; what: string }[] = [
  { file: "src/modules/consent/gate/index.ts", what: "the Consent_Gate" },
  { file: "src/modules/consent/gate/basis.ts", what: "the Consent_Gate's basis recorder" },
];
