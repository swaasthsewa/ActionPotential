// CR1-R53.3 (task 56.1): operator TOTP secrets are stored encrypted with AES-256-GCM under OPS_TOTP_KEY.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { SecretBoxError, openSecret, sealSecret, secretBoxKey } from "../../src/ops/secret-box.ts";
import { generateSecret } from "../../src/ops/totp.ts";

// Test keys are made at run time, so no key-shaped literal sits in the source for the secret scanner.
const keyText = (fill: number): string => Buffer.alloc(32, fill).toString("base64");
const KEY = secretBoxKey(keyText(7));
const OTHER_KEY = secretBoxKey(keyText(8));

test("a sealed secret opens again with the same key and context", () => {
  const secret = generateSecret();
  const box = sealSecret(KEY, secret, "ops@example.com");
  assert.equal(openSecret(KEY, box, "ops@example.com"), secret);
  assert.equal(openSecret(KEY, sealSecret(KEY, "")), "", "an empty plaintext");
  assert.equal(openSecret(KEY, sealSecret(KEY, "naïve ✓")), "naïve ✓", "UTF-8");
});

test("the box is v1.<iv>.<tag>.<ciphertext> in base64url, with a fresh 12-byte IV each time", () => {
  const box = sealSecret(KEY, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  const [version, iv, tag, ct] = box.split(".");
  assert.equal(version, "v1");
  assert.equal(Buffer.from(iv ?? "", "base64url").length, 12);
  assert.equal(Buffer.from(tag ?? "", "base64url").length, 16);
  assert.equal(Buffer.from(ct ?? "", "base64url").length, 32);
  assert.match(box, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(box.includes("GEZDGNBV"), false, "the plaintext does not show");
  assert.notEqual(sealSecret(KEY, "same"), sealSecret(KEY, "same"), "random IV");
});

test("any change to the box is refused", () => {
  const box = sealSecret(KEY, generateSecret());
  const parts = box.split(".");
  const flip = (s: string): string => {
    const b = Buffer.from(s, "base64url");
    b[0] = (b[0] as number) ^ 1;
    return b.toString("base64url");
  };
  for (const i of [1, 2, 3]) {
    const changed = parts.map((p, j) => (j === i ? flip(p) : p)).join(".");
    assert.throws(() => openSecret(KEY, changed), SecretBoxError, `part ${i}`);
  }
  for (const bad of ["", "v1", "v2." + parts.slice(1).join("."), parts.slice(0, 3).join("."), `${box}.x`, box.replace(/\./g, ":"), `v1.${parts[1]}.${parts[2]}.${parts[3]}!`]) {
    assert.throws(() => openSecret(KEY, bad), SecretBoxError, bad);
  }
  // A shortened tag is refused, not accepted as a weaker check.
  const shortTag = [parts[0], parts[1], Buffer.from(parts[2] ?? "", "base64url").subarray(0, 12).toString("base64url"), parts[3]].join(".");
  assert.throws(() => openSecret(KEY, shortTag), SecretBoxError);
});

test("the wrong key or the wrong context is refused", () => {
  const box = sealSecret(KEY, generateSecret(), "ops@example.com");
  assert.throws(() => openSecret(OTHER_KEY, box, "ops@example.com"), SecretBoxError);
  assert.throws(() => openSecret(KEY, box, "other@example.com"), SecretBoxError, "a box moved to another operator's row");
  assert.throws(() => openSecret(KEY, box), SecretBoxError);
});

test("errors never contain the key, the box or the plaintext", () => {
  const secret = generateSecret();
  const box = sealSecret(KEY, secret);
  try {
    openSecret(OTHER_KEY, box);
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof SecretBoxError);
    for (const s of [secret, box, keyText(7), keyText(8)]) assert.equal(e.message.includes(s), false);
  }
});

test("OPS_TOTP_KEY must be exactly 32 bytes in canonical base64", () => {
  assert.equal(secretBoxKey(keyText(1)).length, 32);
  assert.equal(secretBoxKey(` ${keyText(1)} `).length, 32, "surrounding spaces are trimmed");
  const random = randomBytes(32).toString("base64");
  assert.deepEqual(secretBoxKey(random), Buffer.from(random, "base64"));
  const bad = [
    "",
    Buffer.alloc(31, 1).toString("base64"),
    Buffer.alloc(33, 1).toString("base64"),
    Buffer.alloc(32, 1).toString("hex"),
    Buffer.alloc(32, 255).toString("base64url"), // the URL-safe alphabet
    keyText(1).replace("=", ""), // padding removed
    `${keyText(1).slice(0, 20)}*${keyText(1).slice(21)}`,
    ["correct", "horse", "battery", "staple", "passphrase", "words"].join(" "),
  ];
  for (const b of bad) {
    assert.throws(() => secretBoxKey(b), (e: unknown) => e instanceof SecretBoxError && !e.message.includes(b || "\u0000"), b);
  }
  assert.throws(() => sealSecret(Buffer.alloc(16), "x"), SecretBoxError);
  assert.throws(() => openSecret(Buffer.alloc(16), sealSecret(KEY, "x")), SecretBoxError);
});
