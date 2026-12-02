// Parallax gate and offset maths, and the sweep-step parser (task 15.3; CR1-R23.1, CR1-R23.2, CR1-R23.3; Addendum 15.4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOTION_LEVELS } from "../../src/platform/theme/init-script.ts";
import {
  motionFrom,
  PARALLAX_MAX_X,
  PARALLAX_MAX_Y,
  PARALLAX_MIN_WIDTH,
  PARALLAX_REST,
  parallaxActive,
  parallaxOffset,
  toPx,
} from "../../src/platform/theme/parallax.ts";
import { ARROW_MARKER_ID, SWEEP_STEP_VAR, sweepStepMs } from "../../src/platform/theme/motion.ts";

test("parallax runs only at full and at 640 px and wider", () => {
  assert.equal(PARALLAX_MIN_WIDTH, 640);
  assert.equal(parallaxActive("full", 640), true);
  assert.equal(parallaxActive("full", 1440), true);
  assert.equal(parallaxActive("full", 639), false);
  assert.equal(parallaxActive("full", 639.5), false);
  assert.equal(parallaxActive("full", 360), false);
  assert.equal(parallaxActive("full", 0), false);
  assert.equal(parallaxActive("full", Number.NaN), false);
  assert.equal(parallaxActive("full", Number.POSITIVE_INFINITY), false);
  for (const width of [320, 640, 1440]) {
    assert.equal(parallaxActive("calm", width), false, `calm at ${width}`);
    assert.equal(parallaxActive("off", width), false, `off at ${width}`);
  }
});

test("the data-motion attribute reads as a level, and anything unknown is full", () => {
  for (const m of MOTION_LEVELS) assert.equal(motionFrom(m), m);
  for (const v of [null, undefined, "", "Full", "reduce", "none"]) assert.equal(motionFrom(v), "full", String(v));
});

test("the offset is 0 at the centre, ±10 px across and ±7 px down at the edges", () => {
  assert.equal(PARALLAX_MAX_X, 10);
  assert.equal(PARALLAX_MAX_Y, 7);
  assert.deepEqual(parallaxOffset(500, 400, 1000, 800), { px: 0, py: 0 });
  assert.deepEqual(parallaxOffset(0, 0, 1000, 800), { px: -10, py: -7 });
  assert.deepEqual(parallaxOffset(1000, 800, 1000, 800), { px: 10, py: 7 });
  assert.deepEqual(parallaxOffset(750, 200, 1000, 800), { px: 5, py: -3.5 });
  // Rounded to 0.01 px, so each frame writes a short value.
  assert.deepEqual(parallaxOffset(333, 100, 1000, 900), { px: -3.34, py: -5.44 });
});

test("a pointer outside the viewport is held at the edge, and a bad viewport gives the rest offset", () => {
  assert.deepEqual(parallaxOffset(-200, 5000, 1000, 800), { px: -10, py: 7 });
  assert.deepEqual(parallaxOffset(9999, -1, 1000, 800), { px: 10, py: -7 });
  assert.deepEqual(PARALLAX_REST, { px: 0, py: 0 });
  assert.deepEqual(parallaxOffset(10, 10, 0, 800), PARALLAX_REST);
  assert.deepEqual(parallaxOffset(10, 10, 800, -1), PARALLAX_REST);
  assert.deepEqual(parallaxOffset(Number.NaN, 10, 800, 600), PARALLAX_REST);
  assert.deepEqual(parallaxOffset(10, Number.POSITIVE_INFINITY, 800, 600), PARALLAX_REST);
});

test("every offset stays inside the bounds and never writes -0", () => {
  for (let x = -100; x <= 1100; x += 37) {
    for (let y = -100; y <= 900; y += 41) {
      const o = parallaxOffset(x, y, 1000, 800);
      assert.ok(Math.abs(o.px) <= PARALLAX_MAX_X && Math.abs(o.py) <= PARALLAX_MAX_Y, `${x},${y}`);
      assert.ok(!Object.is(o.px, -0) && !Object.is(o.py, -0), `${x},${y}`);
    }
  }
  assert.equal(toPx(-4.5), "-4.5px");
  assert.equal(toPx(0), "0px");
});

test("sweep step values parse to milliseconds, and anything unreadable is 0 (result at once)", () => {
  assert.equal(SWEEP_STEP_VAR, "--sweep-step");
  assert.equal(ARROW_MARKER_ID, "ap-arrow");
  assert.equal(sweepStepMs("140ms"), 140);
  assert.equal(sweepStepMs(" 220ms "), 220);
  assert.equal(sweepStepMs("0.22s"), 220);
  assert.equal(sweepStepMs(".14s"), 140);
  assert.equal(sweepStepMs("0ms"), 0);
  assert.equal(sweepStepMs("0"), 0);
  for (const bad of [null, undefined, "", "fast", "-140ms", "140px", "1e3ms"]) assert.equal(sweepStepMs(bad), 0, String(bad));
});
