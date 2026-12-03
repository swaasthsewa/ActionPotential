// CR-01 tasks 59.1 and 59.2 (CR1-R54): the shared wording of the operator console tabs: durations, ages, bytes, UTC times
// and days, and the strict day check used by the AI spend and audit filters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, agoWords, bytesWords, countText, daysFrom, durationWords, flatParams, isRealDay, monthWords, utcDateTime, utcDayWords } from "../../src/views/ops-format.ts";

test("durationWords: plain words to two units", () => {
  assert.equal(durationWords(0), "under a second");
  assert.equal(durationWords(-5), "under a second");
  assert.equal(durationWords(Number.NaN), "under a second");
  assert.equal(durationWords(1), "1 second");
  assert.equal(durationWords(59.9), "59 seconds");
  assert.equal(durationWords(60), "1 minute");
  assert.equal(durationWords(3599), "59 minutes");
  assert.equal(durationWords(3600), "1 hour");
  assert.equal(durationWords(2 * 3600 + 5 * 60), "2 hours 5 minutes");
  assert.equal(durationWords(86_400), "1 day");
  assert.equal(durationWords(3 * 86_400 + 4 * 3600 + 59), "3 days 4 hours");
});

test("agoWords: a future time from clock skew reads just now", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  assert.equal(agoWords(new Date("2026-12-03T11:59:48Z"), now), "12 seconds ago");
  assert.equal(agoWords(new Date("2026-12-03T12:00:05Z"), now), "just now");
});

test("bytesWords: 1,024-based units", () => {
  assert.equal(bytesWords(0), "0 bytes");
  assert.equal(bytesWords(1), "1 byte");
  assert.equal(bytesWords(1023), "1023 bytes");
  assert.equal(bytesWords(1024), "1 KB");
  assert.equal(bytesWords(1536), "1.5 KB");
  assert.equal(bytesWords(5 * 1024 * 1024 + 300 * 1024), "5.3 MB");
  assert.equal(bytesWords(150 * 1024 ** 3), "150 GB");
});

test("countText groups the Indian way and reads 0 for nonsense", () => {
  assert.equal(countText(123456), "1,23,456");
  assert.equal(countText(-3), "0");
  assert.equal(countText(Number.POSITIVE_INFINITY), "0");
});

test("UTC times and days", () => {
  assert.equal(utcDateTime(new Date("2026-12-03T14:05:00Z")), "3 Dec 2026, 14:05 UTC");
  assert.equal(utcDateTime(new Date("nonsense")), "Unknown time");
  assert.equal(utcDayWords("2026-12-03"), "Thu 3 Dec 2026");
  assert.equal(monthWords("2026-12"), "December 2026");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(daysFrom("2026-01-01", "2026-12-31"), 364);
});

test("isRealDay refuses impossible days and other shapes", () => {
  assert.equal(isRealDay("2028-02-29"), true);
  for (const bad of ["2026-02-29", "2026-02-30", "2026-13-01", "2026-1-01", "20260101", "", undefined, null, "2026-01-01T00:00"]) assert.equal(isRealDay(bad), false, String(bad));
});

test("flatParams keeps the first value of each query key", () => {
  assert.deepEqual(flatParams({ a: ["1", "2"], b: "x", c: undefined }), { a: "1", b: "x", c: undefined });
  assert.deepEqual(flatParams(undefined), {});
});
