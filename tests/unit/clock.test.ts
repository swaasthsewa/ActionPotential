import { test } from "node:test";
import assert from "node:assert/strict";
import { now } from "../../src/platform/clock/index.ts";

const fixed = () => new Date("2026-01-10T00:00:00.000Z");

test("offset 0 returns system time", () => {
  assert.equal(now({ clockOffsetDays: 0 }, fixed).toISOString(), "2026-01-10T00:00:00.000Z");
});

test("offset days are added to system time", () => {
  assert.equal(now({ clockOffsetDays: 30 }, fixed).toISOString(), "2026-02-09T00:00:00.000Z");
});

test("default source is the real clock", () => {
  assert.ok(Math.abs(now({ clockOffsetDays: 0 }).getTime() - Date.now()) < 1000);
});
