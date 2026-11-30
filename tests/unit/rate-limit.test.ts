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

test("the map is capped when many keys arrive in one window", () => {
  const rl = createRateLimiter(1, 1000, () => 0, 10);
  for (let i = 0; i < 100; i++) rl.hit(`k${i}`);
  // The oldest keys were dropped, so k0 gets a fresh budget; the newest key is still limited.
  assert.equal(rl.hit("k0").allowed, true);
  assert.equal(rl.hit("k99").allowed, false);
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
