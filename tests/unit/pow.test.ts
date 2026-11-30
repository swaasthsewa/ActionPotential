// Task 15.2: proof of work for the Visitor_Form.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { issueChallenge, leadingZeroBits, POW_BITS, POW_MAX_AGE_MS, POW_SCRIPT, verifyPow } from "../../src/platform/security/pow.ts";

const S = "pow-secret";
const T = 1_000_000;
const solve = (c: string, bits = POW_BITS) => {
  for (let i = 0; ; i++) if (leadingZeroBits(createHash("sha256").update(`${c}:${i}`).digest()) >= bits) return String(i);
};

test("leadingZeroBits counts zero bits across bytes", () => {
  assert.equal(leadingZeroBits(Buffer.from([0x80])), 0);
  assert.equal(leadingZeroBits(Buffer.from([0x01])), 7);
  assert.equal(leadingZeroBits(Buffer.from([0x00, 0x10])), 11);
  assert.equal(leadingZeroBits(Buffer.from([0x00, 0x00])), 16);
});

test("a solved fresh challenge verifies; a wrong nonce, a forged mac, another secret and a stale challenge do not", () => {
  const c = issueChallenge(S, T);
  const n = solve(c);
  assert.deepEqual(verifyPow(S, c, n, T + 1000), { ok: true });
  assert.equal(verifyPow(S, c, "x", T).ok, false);
  assert.deepEqual(verifyPow(S, c.slice(0, -2) + "AA", n, T), { ok: false, reason: "forged" });
  assert.deepEqual(verifyPow("other", c, n, T), { ok: false, reason: "forged" });
  assert.deepEqual(verifyPow(S, c, n, T + POW_MAX_AGE_MS + 1), { ok: false, reason: "expired" });
  assert.deepEqual(verifyPow(S, c, n, T - 120_000), { ok: false, reason: "expired" });
});

test("missing or oversized input is refused", () => {
  for (const [c, n] of [[undefined, "1"], ["", "1"], ["a.b.c", ""], [issueChallenge(S, T), "1".repeat(41)], [5, "1"]] as [unknown, unknown][]) {
    assert.equal(verifyPow(S, c, n, T).ok, false);
  }
});

test("the browser script uses the same bit count and hash input as the server", () => {
  assert.ok(POW_SCRIPT.includes(`bits=${POW_BITS}`));
  assert.ok(POW_SCRIPT.includes('c.value+":"+i'));
  assert.ok(!POW_SCRIPT.includes("</script"));
});
