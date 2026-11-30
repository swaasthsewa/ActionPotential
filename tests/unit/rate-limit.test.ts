import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPublicRoute, createRateLimiter } from "../../src/platform/security/rate-limit.ts";

test("window expiry resets the count", () => {
  let t = 0;
  const rl = createRateLimiter(1, 1000, () => t);
  assert.equal(rl.hit("a").allowed, true);
  assert.equal(rl.hit("a").allowed, false);
  t = 1000;
  assert.equal(rl.hit("a").allowed, true);
});

test("at the cap a new key is rejected and live buckets are kept", () => {
  let t = 0;
  const rl = createRateLimiter(2, 1000, () => t, 10);
  for (let i = 0; i < 10; i++) rl.hit(`k${i}`);
  t = 400;
  const r = rl.hit("new");
  assert.equal(r.allowed, false);
  assert.equal(r.retryAfterSeconds, 1);
  // Existing keys still count toward their own limit: k0 had one hit, so one more is allowed, then refused.
  assert.equal(rl.hit("k0").allowed, true);
  assert.equal(rl.hit("k0").allowed, false);
  assert.equal(rl.hit("new").allowed, false);
});

test("rejected new keys report the time until the earliest bucket expires", () => {
  let t = 0;
  const rl = createRateLimiter(1, 10_000, () => t, 2);
  rl.hit("a");
  t = 4000;
  rl.hit("b");
  t = 5000;
  assert.equal(rl.hit("c").retryAfterSeconds, 5);
});

test("new keys are admitted once the window has passed", () => {
  let t = 0;
  const rl = createRateLimiter(1, 1000, () => t, 3);
  for (let i = 0; i < 3; i++) rl.hit(`k${i}`);
  assert.equal(rl.hit("new").allowed, false);
  t = 1000;
  assert.equal(rl.hit("new").allowed, true);
  assert.equal(rl.hit("new").allowed, false);
  assert.equal(rl.hit("k0").allowed, true);
});

test("expired buckets are evicted by the periodic sweep", () => {
  let t = 0;
  const rl = createRateLimiter(1, 1000, () => t, 1000);
  for (let i = 0; i < 10; i++) rl.hit(`k${i}`);
  t = 5000;
  for (let i = 0; i < 64; i++) rl.hit("other");
  assert.equal(rl.hit("k1").allowed, true);
});

test("an IP refusal does not spend receipt budget", () => {
  const ip = createRateLimiter(1, 1000, () => 0);
  const receipt = createRateLimiter(1, 1000, () => 0);
  assert.equal(checkPublicRoute(ip, receipt, "1.1.1.1", "r").allowed, true);
  assert.equal(checkPublicRoute(ip, receipt, "1.1.1.1", "r2").allowed, false);
  assert.equal(receipt.hit("receipt:r2").allowed, true);
});
