// Plan limits at the enforcement points (CR-01 task 63.2; CR1-R56.2, CR1-R56.3, CR1-R56.5, CR1-R56.6, CR1-P10, CR1-P11).
// Every function runs on the action's own workspace transaction (`tx` from withWorkspace), so the count and the action commit
// or roll back together. Two ways to meet a limit:
//   enforce       a counted action that a hard limit may refuse. A refusal throws LimitRefused inside the transaction, so
//                 withWorkspace rolls back everything the action wrote before the check (for example the old MCP key it
//                 deleted). Routes catch it with isLimitRefused and answer their fixed `?error=limit_<key>` code, or a JSON
//                 403 or 429 with the refusal text (src/views/limit-notices.ts builds it from the current values).
//   countAlways   an action no limit may block (the visitor consent form, CR1-R56.6; the capture sync, whose keys are soft by
//                 OD-Z = A, CR1-R56.7). It is counted as enforce counts it, and a hard limit that would refuse it is counted
//                 past instead: a month key gets the count without the check, a standing key needs nothing (its rows are the
//                 count).
// Standing and per-action keys are only measured when the plan limits them (their rows are their count, so nothing is lost),
// and month keys are always counted, also with no plan, as checkAndCount does. Minute keys are the per-process limiters of
// ./minute-limiter.ts and ai_tokens_day is the AI Gateway's budget store; neither comes here.
import { withWorkspace, type TxClient } from "../tenancy/index.ts";
import { keyClass, limitFor, type LimitKey } from "./index.ts";
import { checkAndCount, count, planLimits, type LimitDecision } from "./pg-store.ts";

const NAME = "LimitRefused";

/** A hard plan limit refused the action. Thrown inside the action's transaction; nothing of the action is kept. */
export class LimitRefused extends Error {
  readonly decision: LimitDecision;
  constructor(decision: LimitDecision) {
    super(`the plan's hard limit on ${decision.key} refused the action`);
    this.name = NAME;
    this.decision = decision;
  }
  get key(): LimitKey {
    return this.decision.key;
  }
}

/** True for a LimitRefused, also one that crossed a bundle boundary (the same name and a decision with a key). */
export function isLimitRefused(e: unknown): e is LimitRefused {
  if (e instanceof LimitRefused) return true;
  const d = (e as { name?: unknown; decision?: { key?: unknown } } | null | undefined) ?? null;
  return d !== null && d.name === NAME && typeof d.decision?.key === "string";
}

/** A standing or per-action key the plan does not limit needs no measuring: its rows are its count. */
async function needsCheck(tx: TxClient, ws: string, key: LimitKey): Promise<boolean> {
  const cls = keyClass(key);
  if (cls !== "standing" && cls !== "per_action") return true;
  return limitFor(await planLimits(tx, ws), key) !== null;
}

/**
 * Checks and counts one action (checkAndCount) and throws LimitRefused at a hard limit. Returns the decision, or null when the
 * plan does not limit a standing or per-action key. For a standing key, call it before inserting the new row, in the same
 * transaction (the advisory lock in checkAndCount serialises concurrent actions).
 */
export async function enforce(tx: TxClient, ws: string, key: LimitKey, n: number, now: Date): Promise<LimitDecision | null> {
  if (!(await needsCheck(tx, ws, key))) return null;
  const d = await checkAndCount(tx, ws, key, n, now);
  if (d.outcome === "refuse") throw new LimitRefused(d);
  return d;
}

/**
 * Counts an action that no limit may block (CR1-R56.6): it goes ahead whatever the plan says. Under a soft limit the overage
 * is recorded (checkAndCount); past a hard limit a month key is counted without the check. Returns the decision, or null as
 * for enforce.
 */
export async function countAlways(tx: TxClient, ws: string, key: LimitKey, n: number, now: Date): Promise<LimitDecision | null> {
  if (!(await needsCheck(tx, ws, key))) return null;
  const d = await checkAndCount(tx, ws, key, n, now);
  if (d.outcome === "refuse" && keyClass(key) === "month") await count(tx, ws, key, n, now);
  return d;
}

/**
 * The visitor consent form's count (CR1-R56.6): one capture of the month, never refused. `client` joins the form's ambient
 * transaction (the createPgTx runner), so a form that fails stores nothing and counts nothing.
 */
export async function countVisitorForm(client: TxClient, ws: string, now: Date): Promise<void> {
  await withWorkspace(client, ws, (tx) => countAlways(tx, ws, "captures_month", 1, now));
}
