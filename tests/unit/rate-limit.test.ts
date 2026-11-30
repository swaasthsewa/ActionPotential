import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPublicRoute, createRateLimiter, ipKeyOf } from "../../src/platform/security/rate-limit.ts";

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

test("IPv6 addresses in one /64 share a key; IPv4 and mapped IPv4 are unchanged", () => {
  assert.equal(ipKeyOf("203.0.113.9"), "203.0.113.9");
  assert.equal(ipKeyOf("::ffff:203.0.113.9"), "203.0.113.9");
  const a = ipKeyOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
  assert.equal(a, ipKeyOf("2001:0db8:0001:0002::1"));
  assert.equal(a, ipKeyOf("2001:DB8:1:2:ffff:ffff:ffff:ffff"));
  assert.notEqual(a, ipKeyOf("2001:db8:1:3::1"));
  assert.equal(ipKeyOf("not an ip:"), "not an ip:");
});

test("one /64 cannot fill the key map with distinct addresses", () => {
  const ip = createRateLimiter(1000, 60_000, () => 0, 3);
  const receipt = createRateLimiter(1000, 60_000, () => 0, 3);
  for (let i = 0; i < 50; i++) checkPublicRoute(ip, receipt, `2001:db8:1:2::${i.toString(16)}`);
  assert.equal(checkPublicRoute(ip, receipt, "198.51.100.7").allowed, true);
});

test("hex-form IPv4-mapped addresses key on the IPv4 address, not the shared zero prefix", () => {
  assert.equal(ipKeyOf("::ffff:102:304"), "1.2.3.4");
  assert.equal(ipKeyOf("0:0:0:0:0:ffff:cb00:7109"), "203.0.113.9");
  assert.notEqual(ipKeyOf("::ffff:102:304"), ipKeyOf("::1"));
  assert.notEqual(ipKeyOf("::ffff:102:304"), ipKeyOf("::ffff:506:708"));
});
