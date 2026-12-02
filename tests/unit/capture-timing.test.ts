// Expo Mode capture timing (CR-01 task 40.1): CR1-R43.2, OD-S = A. The timing check, the median, the button-label rule and the
// sync that carries the pair to the server (validateSync in src/modules/capture).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAPTURE_LABEL_FAST,
  CAPTURE_LABEL_PLAIN,
  captureButtonLabel,
  captureSeconds,
  LABEL_WINDOW,
  median,
  parseDeviceTimings,
  pushDeviceTiming,
  validTiming,
} from "../../src/views/capture-timing.ts";
import { validateSync } from "../../src/modules/capture/index.ts";

const T0 = "2026-12-01T09:59:50.000Z";
const at = (seconds: number) => new Date(Date.parse(T0) + seconds * 1000).toISOString();

test("a timing pair is kept only when both parse, it runs forwards and it spans at most 10 minutes", () => {
  assert.deepEqual(validTiming(T0, at(8.4)), { startedAt: T0, savedAt: at(8.4) });
  assert.deepEqual(validTiming(T0, T0), { startedAt: T0, savedAt: T0 }, "zero seconds is allowed");
  assert.deepEqual(validTiming(T0, at(600)), { startedAt: T0, savedAt: at(600) }, "exactly 10 minutes is allowed");
  assert.equal(validTiming(T0, at(600.001)), null, "over 10 minutes is dropped");
  assert.equal(validTiming(at(5), T0), null, "saved before started is dropped");
  assert.equal(validTiming(T0, null), null);
  assert.equal(validTiming(undefined, at(3)), null);
  assert.equal(validTiming("", at(3)), null);
  assert.equal(validTiming("yesterday-ish", at(3)), null);
  assert.equal(validTiming(1764583190000, at(3)), null, "numbers are not accepted");
  assert.equal(validTiming(`${T0}${" ".repeat(50)}`, at(3)), null, "an over-long value is not parsed");
  // A phone's time zone offset is normalised to UTC.
  assert.deepEqual(validTiming("2026-12-01T15:29:50.000+05:30", at(2)), { startedAt: T0, savedAt: at(2) });
  assert.equal(captureSeconds(T0, at(8.4)), 8.4);
  assert.equal(captureSeconds(at(9), T0), null);
});

test("the median handles odd, even, unsorted and empty lists, and ignores bad values", () => {
  assert.equal(median([]), null);
  assert.equal(median([7]), 7);
  assert.equal(median([12, 3, 8]), 8);
  assert.equal(median([4, 10, 2, 8]), 6);
  assert.equal(median([Number.NaN, -1, Number.POSITIVE_INFINITY, 5]), 5);
  assert.equal(median([Number.NaN]), null);
});

test("the button says 'under 10 seconds' only when the measured median is under 10 seconds (CR1-R43.2)", () => {
  assert.equal(captureButtonLabel([], null), CAPTURE_LABEL_PLAIN, "nothing measured yet");
  assert.equal(captureButtonLabel([8.4, 9, 7], null), CAPTURE_LABEL_FAST);
  assert.equal(captureButtonLabel([10], null), CAPTURE_LABEL_PLAIN, "exactly 10 s is not under 10 s");
  assert.equal(captureButtonLabel([9.9], null), CAPTURE_LABEL_FAST);
  assert.equal(captureButtonLabel([30, 30, 2], null), CAPTURE_LABEL_PLAIN);
  // A phone with no timing of its own uses the workspace's last 20.
  assert.equal(captureButtonLabel([], 6.2), CAPTURE_LABEL_FAST);
  assert.equal(captureButtonLabel([], 14), CAPTURE_LABEL_PLAIN);
  assert.equal(captureButtonLabel([], Number.NaN), CAPTURE_LABEL_PLAIN);
  // The phone's own record decides once it has one.
  assert.equal(captureButtonLabel([25], 4), CAPTURE_LABEL_PLAIN);
  assert.equal(captureButtonLabel([4], 25), CAPTURE_LABEL_FAST);
  // Only the last 20 captures count: 20 fast ones after 30 slow ones read as fast.
  assert.equal(captureButtonLabel([...Array(30).fill(40), ...Array(LABEL_WINDOW).fill(5)], null), CAPTURE_LABEL_FAST);
  assert.equal(captureButtonLabel([...Array(LABEL_WINDOW).fill(5), ...Array(11).fill(40)], null), CAPTURE_LABEL_PLAIN);
  assert.equal(CAPTURE_LABEL_FAST, "Capture in under 10 seconds");
  assert.equal(CAPTURE_LABEL_PLAIN, "Capture");
});

test("the phone keeps its last 20 timings and reads a damaged store as none", () => {
  let list: number[] = [];
  for (let i = 0; i < 25; i++) list = pushDeviceTiming(list, i);
  assert.equal(list.length, LABEL_WINDOW);
  assert.deepEqual(list.slice(0, 2), [5, 6]);
  assert.deepEqual(pushDeviceTiming([1], null), [1], "a capture with no valid timing changes nothing");
  assert.deepEqual(pushDeviceTiming([], 8.444), [8.4]);
  assert.deepEqual(parseDeviceTimings(JSON.stringify([1, 2.5, "x", -3, 9999, null])), [1, 2.5]);
  assert.deepEqual(parseDeviceTimings("{not json"), []);
  assert.deepEqual(parseDeviceTimings(JSON.stringify({ a: 1 })), []);
  assert.deepEqual(parseDeviceTimings(null), []);
});

const input = (over: Record<string, unknown> = {}) => ({
  clientCaptureId: "abcdef0123456789",
  eventId: "22222222-2222-4222-8222-222222222222",
  tag: "hot",
  agreement: "card_given",
  note: "",
  capturedAt: at(8),
  image: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
  ...over,
});

test("the sync carries a plausible pair and stores an implausible one as no timing, never refusing the card", () => {
  const ok = validateSync(input({ startedAt: T0, savedAt: at(8) }), "2026-12-01T10:00:00.000Z");
  assert.ok(ok.ok);
  assert.equal(ok.ok && ok.capture.startedAt, T0);
  assert.equal(ok.ok && ok.capture.savedAt, at(8));
  for (const over of [{}, { startedAt: at(9), savedAt: T0 }, { startedAt: T0, savedAt: at(3600) }, { startedAt: "x", savedAt: at(1) }, { startedAt: "", savedAt: "" }]) {
    const r = validateSync(input(over), "2026-12-01T10:00:00.000Z");
    assert.ok(r.ok, JSON.stringify(over));
    assert.equal(r.ok && r.capture.startedAt, null);
    assert.equal(r.ok && r.capture.savedAt, null);
  }
});
