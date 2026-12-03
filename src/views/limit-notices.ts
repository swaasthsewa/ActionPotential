// Plan limit words for the pages (CR-01 task 63.2; CR1-R56.4, CR1-R56.5, CR1-R56.8; Addendum 16.5). Pure, unit tested in
// tests/unit/limit-notices.test.ts; the reads are src/views/limit-notices-store.ts and the markup components/limit-notices.tsx.
//   * The 80% notices on Today and /admin: one per limited key at or past 80% of its value (usageLevel), in sun, and in coral
//     once the value is reached. Plain sentences with the numbers and when the count resets, for example "You have used 41 of
//     50 captures this month. The count resets on 1 January." Never on a demo copy (showsNotice, CR1-R56.8). A workspace with
//     no plan has no notices: only AI_DAILY_TOKEN_BUDGET caps it, and the AI usage tab shows that.
//   * The refusal at a hard limit: a route answers a fixed `?error=limit_<key>` code (limitErrorCode), and the page builds the
//     words from the current values here (limitRefusal, which is refusalText), never from text in the URL.
import { dailyTokenCap, KEY_CLASS, LIMIT_KEYS, limitFor, refusalText, resetWhen, showsNotice, usageLevel, type Limit, type LimitKey, type PlanLimits, type Refusal } from "../platform/limits/index.ts";
import { groupIndian } from "./money.ts";
import { safeTimeZone } from "./zoned-time.ts";

export const LIMIT_ERROR_PREFIX = "limit_";
export type LimitErrorCode = `limit_${LimitKey}`;

/** The fixed ?error= code a route answers when a hard limit refused the action. */
export const limitErrorCode = (key: LimitKey): LimitErrorCode => `${LIMIT_ERROR_PREFIX}${key}` as LimitErrorCode;

/** The limit key of a fixed ?error= code, or null for any other value. */
export function limitKeyOfError(code: string | null | undefined): LimitKey | null {
  if (typeof code !== "string" || !code.startsWith(LIMIT_ERROR_PREFIX)) return null;
  const key = code.slice(LIMIT_ERROR_PREFIX.length);
  return (LIMIT_KEYS as readonly string[]).includes(key) ? (key as LimitKey) : null;
}

/** The keys Today and /admin can show a notice for: what accumulates or is held. The per-minute and per-file keys have none. */
export const NOTICE_KEYS: readonly LimitKey[] = LIMIT_KEYS.filter((k) => KEY_CLASS[k] !== "minute" && KEY_CLASS[k] !== "per_action");

export interface LimitNoticeView {
  key: LimitKey;
  /** sun from 80%, coral once the value is reached. */
  tone: "sun" | "coral";
  text: string;
}

export interface LimitNoticeInput {
  /** The workspace's plan limits, or null when it has no plan. */
  limits: PlanLimits | null;
  /** The figure each key is compared on now (src/platform/limits/pg-store.ts level). A key with no figure has no notice. */
  levels: Partial<Record<LimitKey, number>>;
  now: Date;
  demo: boolean;
  timeZone?: string;
  /** AI_DAILY_TOKEN_BUDGET, which caps a hard ai_tokens_day value (dailyTokenCap). */
  globalBudget: number;
  /** False for staff, who are told to ask the owner. Default true. */
  owner?: boolean;
}

const n = (x: number): string => groupIndian(String(Math.max(0, Math.round(x))));

/** The limit the workspace meets on a key: for ai_tokens_day the plan value capped by AI_DAILY_TOKEN_BUDGET. */
export function effectiveLimit(limits: PlanLimits | null, key: LimitKey, globalBudget: number): Limit | null {
  const l = limitFor(limits, key);
  if (!l || key !== "ai_tokens_day") return l;
  return { value: dailyTokenCap(limits, globalBudget), mode: l.mode };
}

/** "You have used 41 of 50 captures this month." The notices and the Plan and usage bars (src/views/admin-plan.ts) share it. */
export function usedSentence(key: LimitKey, used: number, limit: number): string {
  switch (key) {
    case "captures_month":
      return `You have used ${n(used)} of ${n(limit)} captures this month.`;
    case "imports_month":
      return `You have used ${n(used)} of ${n(limit)} imports this month.`;
    case "ai_tokens_month":
      return `You have used ${n(used)} of ${n(limit)} AI tokens this month.`;
    case "ai_tokens_day":
      return `You have used ${n(used)} of ${n(limit)} AI tokens today.`;
    case "members":
      return `This workspace has ${n(used)} of ${n(limit)} member places in use, counting open invites.`;
    case "events_active":
      return `This workspace has ${n(used)} of ${n(limit)} active events.`;
    case "mcp_keys":
      return `This workspace has ${n(used)} of ${n(limit)} MCP keys.`;
    case "storage_mb":
      return `This workspace stores ${n(used)} MB of its ${n(limit)} MB.`;
    default:
      return `This workspace has used ${n(used)} of ${n(limit)}.`;
  }
}

/** What reaching the value means: a hard limit refuses from now on; past a soft one the use goes ahead and is counted. */
function reachedSentence(limit: Limit, owner: boolean): string {
  const ask = owner ? "ask for a plan change on Admin" : "ask the workspace owner to request a plan change";
  if (limit.mode === "hard") return `The limit is reached, so new ones are refused. To raise it, ${ask}.`;
  return `Use past the limit still goes ahead and is counted for your statement. To raise it, ${ask}.`;
}

/** The notices for Today and /admin, in the order of LIMIT_KEYS. Empty on a demo copy and for a workspace with no plan. */
export function limitNotices(input: LimitNoticeInput): LimitNoticeView[] {
  if (input.demo || !input.limits) return [];
  const tz = safeTimeZone(input.timeZone ?? "UTC");
  const owner = input.owner !== false;
  const out: LimitNoticeView[] = [];
  for (const key of NOTICE_KEYS) {
    const limit = effectiveLimit(input.limits, key, input.globalBudget);
    const used = input.levels[key];
    if (!limit || used === undefined) continue;
    const lvl = usageLevel(limit, used);
    if (!showsNotice(lvl, { demo: input.demo })) continue;
    const parts = [usedSentence(key, used, limit.value), resetWhen(key, input.now, tz)];
    if (lvl === "reached") parts.push(reachedSentence(limit, owner));
    out.push({ key, tone: lvl === "reached" ? "coral" : "sun", text: parts.join(" ") });
  }
  return out;
}

/** For a refusal whose plan no longer limits the key (it changed since), or whose figures could not be read just now. */
export const LIMIT_REFUSED_FALLBACK = "This was refused because the workspace reached a limit of its plan. The plan's details could not be shown just now; try again in a moment.";

export interface LimitRefusalInput {
  key: LimitKey;
  limits: PlanLimits | null;
  /** The key's figure now (level); for the minute keys and import_max_mb, unused. */
  used: number;
  now: Date;
  timeZone?: string;
  globalBudget: number;
  owner?: boolean;
}

/**
 * The words for a `?error=limit_<key>` code, from the current values (CR1-R56.5): why, when the count resets and what to do.
 * Null when the plan no longer limits the key (it changed since the refusal): the page then shows nothing for the code.
 */
export function limitRefusal(input: LimitRefusalInput): Refusal | null {
  const limit = effectiveLimit(input.limits, input.key, input.globalBudget);
  if (!limit) return null;
  const owner = input.owner !== false;
  const base = { key: input.key, limit: limit.value, now: input.now, timeZone: input.timeZone, owner };
  if (input.key === "import_max_mb") {
    // The page does not know the refused file's size (it is not put in the URL), so the reason names the plan's size only.
    const r = refusalText({ ...base, used: 0, adding: limit.value + 1 });
    const why = `That file is larger than the ${n(limit.value)} MB the plan takes in one import.`;
    return { ...r, why, text: `${why} ${r.when} ${r.what}` };
  }
  // A minute key is refused at its value; a counted key at the figure it has now, or at the value if the count fell since.
  const used = KEY_CLASS[input.key] === "minute" ? limit.value : Math.max(input.used, limit.value);
  return refusalText({ ...base, used, adding: 1 });
}
