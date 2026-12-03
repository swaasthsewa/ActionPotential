// View-model for the operator console Demo copies tab (CR-01 task 59.1; CR1-R54.4). Pure. Input: ops_demo_stats() through
// src/ops/pg-store.ts (the number of Demo_Copies, the age of the oldest, the bytes their rows take). "Run demo purge now" posts
// to /api/ops/demo-purge (src/ops/demo-purge.ts), which answers 303 back here with a fixed ?notice= or ?error= code; the text
// comes from the maps below, so nothing from the URL is shown.
import type { OpsDemoStats } from "../ops/pg-store.ts";
import { bytesWords, countText, durationWords } from "./ops-format.ts";

export const DEMO_PURGE_NOTICES = {
  purge_queued: "The demo purge job is queued. The Worker runs it shortly and deletes every demo copy that has expired; copies still in use stay.",
} as const;
export type DemoPurgeNotice = keyof typeof DEMO_PURGE_NOTICES;

export const DEMO_PURGE_ERRORS = {
  purge_failed: "The demo purge could not be queued, so nothing was changed. Try again in a moment.",
  no_workspace: "The demo purge was not queued because there is no workspace to run the job in yet.",
} as const;
export type DemoPurgeError = keyof typeof DEMO_PURGE_ERRORS;

export const demoNoticeText = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(DEMO_PURGE_NOTICES, code) ? DEMO_PURGE_NOTICES[code as DemoPurgeNotice] : null;
export const demoErrorText = (code: string | undefined): string | null =>
  code !== undefined && Object.hasOwn(DEMO_PURGE_ERRORS, code) ? DEMO_PURGE_ERRORS[code as DemoPurgeError] : null;

export interface DemoView {
  count: string;
  oldest: string;
  size: string;
  sentence: string;
}

export const DEMO_STATS_FAILED = "The demo copy figures could not be read right now. Try again in a moment.";

export function demoView(stats: OpsDemoStats): DemoView {
  const n = Math.max(0, stats.count);
  return {
    count: countText(n),
    oldest: n === 0 || stats.oldestAgeSeconds === null ? "No demo copies" : durationWords(stats.oldestAgeSeconds),
    size: bytesWords(stats.bytes),
    sentence:
      n === 0
        ? "There are no demo copies right now."
        : `${n === 1 ? "There is 1 demo copy" : `There are ${countText(n)} demo copies`}. The oldest was made ${durationWords(stats.oldestAgeSeconds ?? 0)} ago, and together they take ${bytesWords(stats.bytes)} in the database.`,
  };
}
