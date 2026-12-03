// Shared wording for the operator console tabs (CR-01 tasks 59.1 and 59.2; CR1-R54). Pure. Times in the console are UTC, the
// zone the heartbeats, the job ages and the AI budget days are counted in, and each time says so. Dates are written by hand
// rather than with Intl, so the server gives the same text whatever ICU data it carries.
import { groupIndian } from "./money.ts";

const DAY_MS = 86_400_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** A whole count with Indian digit grouping: 1,23,456. Negative or non-finite counts read 0. */
export const countText = (n: number): string => groupIndian(String(Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0));

const unit = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * A length of time in plain words, to two units at most: "40 seconds", "5 minutes", "2 hours 5 minutes", "3 days 4 hours".
 * Under a second reads "under a second"; negative or non-finite values count as 0.
 */
export function durationWords(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  if (s < 1) return "under a second";
  if (s < 60) return unit(s, "second");
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) return restMinutes > 0 ? `${unit(hours, "hour")} ${unit(restMinutes, "minute")}` : unit(hours, "hour");
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours > 0 ? `${unit(days, "day")} ${unit(restHours, "hour")}` : unit(days, "day");
}

/** "12 seconds ago"; a time slightly in the future (clock skew between hosts) reads "just now". */
export function agoWords(then: Date, now: Date): string {
  const s = (now.getTime() - then.getTime()) / 1000;
  return s < 1 ? "just now" : `${durationWords(s)} ago`;
}

/** Bytes in plain units (1,024 based): "0 bytes", "512 bytes", "1.5 KB", "3.2 MB", "1.1 GB". */
export function bytesWords(bytes: number): string {
  const b = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
  if (b < 1024) return b === 1 ? "1 byte" : `${b} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = b / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const shown = v >= 100 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, "");
  return `${shown} ${units[i]}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const p2 = (n: number): string => String(n).padStart(2, "0");

/** "3 Dec 2026, 14:05 UTC", 24-hour clock. Written by hand, so every ICU build gives the same text. */
export function utcDateTime(d: Date): string {
  if (Number.isNaN(d.getTime())) return "Unknown time";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} UTC`;
}

/** "Thu 3 Dec 2026" for a UTC day written YYYY-MM-DD. */
export function utcDayWords(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return "Unknown day";
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** True for a real calendar day written YYYY-MM-DD (2026-02-30 is refused). */
export function isRealDay(s: string | undefined | null): s is string {
  if (typeof s !== "string" || !YMD.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The UTC day of an instant, YYYY-MM-DD. */
export const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

/** The UTC day `n` days after `ymd` (n may be negative). */
export const addDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Whole days from `from` to `to` (both YYYY-MM-DD): 0 for the same day. */
export const daysFrom = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS);

/** The UTC month of an instant, YYYY-MM. */
export const utcMonth = (d: Date): string => d.toISOString().slice(0, 7);

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 2026" for YYYY-MM. */
export function monthWords(ym: string): string {
  const d = new Date(`${ym}-01T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}$/.test(ym) || Number.isNaN(d.getTime())) return "Unknown month";
  return `${LONG_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The first query value of a Next.js searchParams entry. */
export const firstParam = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** A Next.js searchParams object as plain first values. */
export function flatParams(q: Record<string, string | string[] | undefined> | undefined): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(q ?? {})) out[k] = firstParam(v);
  return out;
}
