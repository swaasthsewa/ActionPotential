// AC-R12.1, AC-R12.2a, AC-R37.1, AC-R37.2, AC-R37.3, AC-R37.4, AC-R37.12
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalJson, computeDigest, createReceiptSigner, verifyReceipt } from "../../src/modules/consent/receipt/index.ts";
import { createKeyService } from "../../src/platform/keys/index.ts";
import type { ReceiptInput } from "../../src/modules/consent/types.ts";
import { CTX, PERSON, WS } from "./consent-fakes.ts";

const keys = createKeyService("test-master-key-not-a-secret");
let seed = 0;
const signer = (n = 0) =>
  createReceiptSigner({ keys, signingKeyId: "k1", random: (len) => Buffer.alloc(len, ++seed + n), newId: () => "00000000-0000-4000-8000-000000000001" });
const input = (over: Partial<ReceiptInput> = {}): ReceiptInput => ({
  workspaceId: WS,
  personId: PERSON,
  purpose: "follow_up",
  channel: "email",
  basis: "consent",
  method: "self_qr",
  noticeVersion: "v1",
  capturedAt: new Date("2026-12-01T09:00:00.000Z"),
  personal: { name: "Asha Rao", email: "asha@example.com" },
  ...over,
});

test("canonical JSON sorts keys, drops whitespace and is stable (AC-R37.1)", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: "é" } }), '{"a":{"c":"é","d":[1,{"y":2,"z":1}]},"b":1}');
  assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonicalJson({ x: 1, y: 2 }), canonicalJson({ y: 2, x: 1 }));
  assert.throws(() => canonicalJson({ a: NaN }));
});

test("each personal field gets its own salt and hash, and the receipt holds no plain personal value (AC-R37.2, AC-R37.12)", () => {
  const r = signer().buildAndSign(input({ guardian: { name: "Parent" } }), CTX);
  assert.deepEqual(Object.keys(r.fieldHashes), ["email", "guardian", "name"]);
  assert.equal(new Set(Object.values(r.fieldSalts!)).size, 3);
  const blob = JSON.stringify(r);
  for (const v of ["Asha Rao", "asha@example.com", "Parent"]) assert.ok(!blob.includes(v));
  const salt = r.fieldSalts!.name;
  assert.equal(r.fieldHashes.name, createHash("sha256").update(Buffer.from(salt, "hex")).update('"Asha Rao"').digest("hex"));
});

test("same value under different salts hashes differently", () => {
  const a = signer(0).buildAndSign(input(), CTX);
  const b = signer(100).buildAndSign(input(), CTX);
  assert.notEqual(a.fieldHashes.name, b.fieldHashes.name);
});

test("changing any field changes the digest (AC-R37.3)", () => {
  const r = signer().buildAndSign(input(), CTX);
  assert.equal(computeDigest(r), r.payloadDigest);
  const edits: Record<string, unknown>[] = [
    { id: "x" }, { workspaceId: "x" }, { personId: "x" }, { purpose: "event_updates" }, { channel: "whatsapp" }, { basis: "voluntary_provision" },
    { method: "card_given" }, { noticeVersion: "v2" }, { capturedBy: "x" }, { capturedAt: "2026-12-02T09:00:00.000Z" }, { evidenceRef: "x" },
    { fieldHashes: { ...r.fieldHashes, name: "00" } },
  ];
  for (const e of edits) assert.notEqual(computeDigest({ ...r, ...e } as typeof r), r.payloadDigest, JSON.stringify(e));
});

test("digest does not depend on salts or plain values, so erasure keeps it (AC-R37.3)", () => {
  const r = signer().buildAndSign(input(), CTX);
  const withoutSalts = { ...r, fieldSalts: null };
  assert.equal(computeDigest(withoutSalts), r.payloadDigest);
});

test("signature verifies with the public key, stores the key id, and fails after change (AC-R12.2a, AC-R37.4)", () => {
  const r = signer().buildAndSign(input(), CTX);
  assert.equal(r.keyId, "k1");
  const pub = keys.publicKey(WS, "k1");
  assert.ok(verifyReceipt(r, pub));
  assert.ok(!verifyReceipt({ ...r, noticeVersion: "v2" }, pub));
  assert.ok(!verifyReceipt({ ...r, signature: "00" + r.signature.slice(2) }, pub));
  assert.ok(!verifyReceipt(r, keys.publicKey(WS, "k2")));
  assert.ok(!verifyReceipt(r, keys.publicKey("22222222-2222-4222-8222-222222222222", "k1")));
});

test("a receipt for another workspace is refused", () => {
  assert.throws(() => signer().buildAndSign(input({ workspaceId: "22222222-2222-4222-8222-222222222222" }), CTX));
});
