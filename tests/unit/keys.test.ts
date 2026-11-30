import { test } from "node:test";
import assert from "node:assert/strict";
import { sign, verify } from "node:crypto";
import { createKeyService, deriveSeed } from "../../src/platform/keys/index.ts";
import { createLogger } from "../../src/platform/log/index.ts";

const master = "test-master-key-0123456789abcdef0123";
const ws = "0190aaaa-bbbb-7ccc-8ddd-eeeeffff0001";
const der = (k: import("node:crypto").KeyObject) => k.export({ format: "der", type: "pkcs8" }).toString("hex");

test("same inputs give the same key", () => {
  const a = createKeyService(master).signingKey(ws, "k1");
  const b = createKeyService(master).signingKey(ws, "k1");
  assert.equal(der(a), der(b));
  assert.equal(a.asymmetricKeyType, "ed25519");
});

test("a different signing_key_id, workspace or master gives a different key", () => {
  const k = createKeyService(master);
  assert.notEqual(der(k.signingKey(ws, "k1")), der(k.signingKey(ws, "k2")));
  assert.notEqual(der(k.signingKey(ws, "k1")), der(k.signingKey("0190aaaa-bbbb-7ccc-8ddd-eeeeffff0002", "k1")));
  assert.notEqual(der(k.signingKey(ws, "k1")), der(createKeyService(master + "x").signingKey(ws, "k1")));
});

test("sign and verify round trip with publicKey()", () => {
  const k = createKeyService(master);
  const msg = Buffer.from("digest");
  const sig = sign(null, msg, k.signingKey(ws, "k1"));
  assert.ok(verify(null, msg, k.publicKey(ws, "k1"), sig));
  assert.ok(!verify(null, Buffer.from("other"), k.publicKey(ws, "k1"), sig));
  assert.ok(!verify(null, msg, k.publicKey(ws, "k2"), sig));
});

test("seed is 32 bytes and an empty master key is refused", () => {
  assert.equal(deriveSeed(master, ws, "k1").length, 32);
  assert.throws(() => deriveSeed("", ws, "k1"));
});

test("key material never appears in logs", () => {
  const lines: string[] = [];
  const log = createLogger((l) => lines.push(l));
  const k = createKeyService(master);
  const seed = deriveSeed(master, ws, "k1").toString("hex");
  log.log("info", "signing", { workspaceId: ws, signingKeyId: "k1", masterKey: master, seed, privateKey: der(k.signingKey(ws, "k1")) });
  const out = lines.join("\n");
  for (const secret of [master, seed, der(k.signingKey(ws, "k1"))]) assert.ok(!out.includes(secret));
});
