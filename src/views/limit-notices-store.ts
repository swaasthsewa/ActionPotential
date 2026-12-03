// Reads for the plan limit notices and refusals (CR-01 task 63.2; CR1-R56.4, CR1-R56.5): the workspace's plan, its time zone
// and clock, and the figure of each key the words need, in one workspace transaction (forced RLS, role ap_app). Only keys the
// plan limits are measured, so a workspace with no plan costs one plan read and nothing more. The words are built by
// src/views/limit-notices.ts.
import { withWorkspace, type TxClient } from "../platform/tenancy/index.ts";
import { now as clockNow } from "../platform/clock/index.ts";
import { KEY_CLASS, limitFor, type LimitKey, type PlanLimits } from "../platform/limits/index.ts";
import { level, planLimits } from "../platform/limits/pg-store.ts";

export interface LimitState {
  limits: PlanLimits | null;
  levels: Partial<Record<LimitKey, number>>;
  timeZone: string;
  /** The workspace's now (the Clock with its clock_offset_days), which the counts were made with. */
  now: Date;
}

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] } | undefined)?.rows ?? []) as Row[];

/** The plan, the time zone and the figures of `keys` that the plan limits (minute and per-file keys have no figure). */
export async function loadLimitState(client: TxClient, ws: string, keys: readonly LimitKey[], system?: () => Date): Promise<LimitState> {
  return withWorkspace(client, ws, async (tx) => {
    const w = rowsOf(await tx.query("SELECT timezone, clock_offset_days FROM workspaces WHERE id = $1::uuid", [ws]))[0];
    const at = clockNow({ clockOffsetDays: Number(w?.clock_offset_days ?? 0) }, system);
    const limits = await planLimits(tx, ws);
    const levels: Partial<Record<LimitKey, number>> = {};
    for (const key of keys) {
      const cls = KEY_CLASS[key];
      if (cls === "minute" || cls === "per_action" || !limitFor(limits, key)) continue;
      levels[key] = await level(tx, ws, key, at);
    }
    return { limits, levels, timeZone: typeof w?.timezone === "string" ? w.timezone : "UTC", now: at };
  });
}
