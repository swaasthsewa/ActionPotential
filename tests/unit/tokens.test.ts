import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hashToken, newToken } from "../../src/platform/security/tokens.ts";

test("a token carries 128 random bits and is unique", () => {
  const a = newToken();
  assert.equal(Buffer.from(a.token, "base64url").length, 16);
  assert.notEqual(a.token, newToken().token);
});

test("only the SHA-256 hash is derived for storage and it round trips", () => {
  const { token, hash } = newToken();
  assert.equal(hash.length, 32);
  assert.deepEqual(hash, createHash("sha256").update(token).digest());
  assert.deepEqual(hashToken(token), hash);
  assert.ok(!hash.toString("base64url").includes(token));
});
