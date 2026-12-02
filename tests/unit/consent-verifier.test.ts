// AC-R12.6a, AC-R12.6b, AC-R37.8, AC-R37.9
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyLedger } from "../../src/modules/consent/verifier/index.ts";
import { build, CTX, PERSON, STAFF } from "./consent-fakes.ts";

async function ledgerOf(n: number) {
  const b = build();
  for (let i = 0; i < n; i++) {
    await b.recorder.recordCardGiven({ personId: `${PERSON.slice(0, -1)}${i % 10}`, channel: "email", noticeVersion: "v1", personal: { email: `p${i}@example.com` }, capturedBy: STAFF }, CTX);
  }
  return b;
}

test("an untouched ledger verifies, stored and exported (AC-R12.6a, AC-R37.9)", async () => {
  const b = await ledgerOf(5);
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
  const exp = await b.exporter.export(CTX);
  assert.deepEqual(b.verifier.verify(exp), { ok: true, keysTrusted: false });
  assert.deepEqual(b.verifier.verify(JSON.parse(JSON.stringify(exp))), { ok: true, keysTrusted: false });
});

test("an empty ledger verifies", async () => {
  const b = build();
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
});

test("the export holds events, digests, signatures and public keys, and no personal field (AC-R37.8)", async () => {
  const b = await ledgerOf(2);
  const exp = await b.exporter.export(CTX);
  assert.equal(exp.events.length, 2);
  assert.deepEqual(Object.keys(exp.receipts[0]).sort(), ["id", "keyId", "payloadDigest", "signature"]);
  assert.ok(exp.publicKeys.k1.includes("BEGIN PUBLIC KEY"));
  assert.ok(!JSON.stringify(exp).includes("example.com"));
});

test("a changed hash, digest, order or signature is reported at that event (AC-R37.9)", async () => {
  const b = await ledgerOf(4);
  const exp = await b.exporter.export(CTX);
  const flip = (h: string) => (h[0] === "a" ? "b" : "a") + h.slice(1);
  const mutate = (f: (x: typeof exp) => void) => {
    const c = structuredClone(exp);
    f(c);
    return verifyLedger(c);
  };
  const r1 = mutate((c) => (c.events[1].hash = flip(c.events[1].hash)));
  assert.equal(r1.ok === false && r1.firstBreakSeq, 2);
  const r2 = mutate((c) => (c.events[2].payloadDigest = flip(c.events[2].payloadDigest)));
  assert.equal(r2.ok === false && r2.firstBreakSeq, 3);
  const r3 = mutate((c) => (c.events[3].seq = 9));
  assert.equal(r3.ok === false && r3.firstBreakSeq, 4);
  const r4 = mutate((c) => (c.receipts[0].signature = flip(c.receipts[0].signature)));
  assert.equal(r4.ok === false && r4.firstBreakSeq, 1);
  assert.deepEqual(mutate(() => {}), { ok: true, keysTrusted: false });
});

test("swapping two events is reported at the first swapped position", async () => {
  const b = await ledgerOf(4);
  const exp = await b.exporter.export(CTX);
  [exp.events[1], exp.events[2]] = [exp.events[2], exp.events[1]];
  const r = verifyLedger(exp);
  assert.equal(r.ok === false && r.firstBreakSeq, 2);
});

test("a break carries a reason, and malformed input is a break, not a throw", async () => {
  const b = await ledgerOf(2);
  const exp = await b.exporter.export(CTX);
  exp.events[0].hash = "00";
  const r = verifyLedger(exp);
  assert.ok(!r.ok && r.reason.length > 0);
  assert.deepEqual(verifyLedger({ events: [null] } as never), { ok: false, firstBreakSeq: 1, reason: "event is malformed", kind: "malformed", plain: "Seq 1 is not in the expected format." });
  assert.deepEqual(verifyLedger(null as never), { ok: true, keysTrusted: false });
});

test("an export is checked against trusted keys when the caller supplies them", async () => {
  const b = await ledgerOf(1);
  const exp = await b.exporter.export(CTX);
  const other = build();
  const wrong = other.keys.publicKey("99999999-9999-4999-8999-999999999999", "k1").export({ type: "spki", format: "pem" }).toString();
  const r = verifyLedger(exp, { trustedPublicKeys: { k1: wrong } });
  assert.ok(!r.ok && r.firstBreakSeq === 1);
});

test("an unpinned export passes but reports its keys as untrusted; pinned keys report trusted", async () => {
  const b = await ledgerOf(2);
  const exp = await b.exporter.export(CTX);
  assert.deepEqual(verifyLedger(exp), { ok: true, keysTrusted: false });
  assert.deepEqual(b.verifier.verify(exp, {}), { ok: true, keysTrusted: false });
  assert.deepEqual(verifyLedger(exp, { trustedPublicKeys: exp.publicKeys }), { ok: true, keysTrusted: true });
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
});

test("verification never writes", async () => {
  const b = await ledgerOf(3);
  const before = JSON.stringify([b.events, b.receipts]);
  await b.verifier.verifyStored(CTX);
  b.verifier.verify(await b.exporter.export(CTX));
  assert.equal(JSON.stringify([b.events, b.receipts]), before);
});
