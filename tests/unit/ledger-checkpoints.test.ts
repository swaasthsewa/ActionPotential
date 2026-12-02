// Ledger_Checkpoints and the checkpoint-aware verifier, with in-memory fakes (original task 33.1; AC-R12.8, AC-P8b, AC-R37.8,
// AC-R37.9, CR1-R39.3, CR1-R40.1). The Postgres side is in tests/unit/checkpoints-pg.test.ts and Property 9 in
// tests/unit/checkpoint-truncation-property-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { eventHash } from "../../src/modules/consent/ledger/index.ts";
import {
  ChainShorterThanCheckpoint,
  checkpointDigest,
  checkpointView,
  createCheckpointWriter,
  hourlyLedgerCheckpoint,
  ledgerCheckpointHandler,
  LEDGER_CHECKPOINT_QUEUE,
  signCheckpoint,
  verifyCheckpointSignature,
  type CheckpointStore,
} from "../../src/modules/consent/checkpoint/index.ts";
import { createLedgerExporter, plainResult, verifyExport, verifyLedger, type LedgerExport } from "../../src/modules/consent/verifier/index.ts";
import { SAMPLE_KEY_ID, SAMPLE_WORKSPACE_ID, sampleKeys, samplePublicKeys } from "../../src/modules/consent/sample-key.ts";
import type { LedgerCheckpoint } from "../../src/modules/consent/types.ts";
import { build, CTX, PERSON, STAFF, WS } from "./consent-fakes.ts";

/** A CheckpointStore over the consent fakes' events. */
function checkpointStore(events: () => { seq: number; hash: string }[], keyId = "k1") {
  const rows: LedgerCheckpoint[] = [];
  const store: CheckpointStore = {
    withLock: async (_ws, fn) =>
      fn({
        head: async () => {
          const e = events();
          return e.length ? { seq: e[e.length - 1].seq, hash: e[e.length - 1].hash } : null;
        },
        latest: async () => rows[rows.length - 1] ?? null,
        signingKeyId: async () => keyId,
        insert: async (c) => void rows.push(c),
      }),
    latest: async () => rows[rows.length - 1] ?? null,
    all: async () => [...rows],
  };
  return { store, rows };
}

async function ledgerWithCheckpoints(n: number, checkpointAt: number[]) {
  const b = build();
  const cps = checkpointStore(() => b.events.get(WS) ?? []);
  const writer = createCheckpointWriter({ store: cps.store, keys: b.keys, system: b.system });
  for (let i = 1; i <= n; i++) {
    await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: `n${i}` }, capturedBy: STAFF }, CTX);
    if (checkpointAt.includes(i)) await writer.writeIfMoved(CTX);
  }
  const exporter = createLedgerExporter({ store: b.store, keys: b.keys, checkpoints: cps.store });
  const exp: LedgerExport = JSON.parse(JSON.stringify(await exporter.export(CTX)));
  return { b, cps, writer, exp, keys: { trustedPublicKeys: exp.publicKeys } };
}

test("a checkpoint signs its seq, head hash, time and key id with the workspace key, and any change breaks the signature", () => {
  const keys = createKeyService("test-master-key-not-a-secret");
  const c = { workspaceId: WS, seq: 3, headHash: "ab".repeat(32), at: "2026-12-01T09:00:00.000Z", keyId: "k1" };
  const cp: LedgerCheckpoint = { id: "x", ...c, signature: signCheckpoint(c, keys.signingKey(WS, "k1")) };
  const pub = keys.publicKey(WS, "k1");
  assert.ok(verifyCheckpointSignature(cp, pub));
  for (const change of [{ seq: 4 }, { headHash: "cd".repeat(32) }, { at: "2026-12-01T09:00:01.000Z" }, { keyId: "k2" }, { workspaceId: "22222222-2222-4222-8222-222222222222" }]) {
    assert.equal(verifyCheckpointSignature({ ...cp, ...change }, pub), false, JSON.stringify(change));
  }
  assert.equal(verifyCheckpointSignature(cp, keys.publicKey(WS, "k2")), false, "another key");
  assert.equal(verifyCheckpointSignature({ ...cp, signature: "zz" }, pub), false, "never throws");
  assert.notEqual(checkpointDigest(c), checkpointDigest({ ...c, seq: 2 }));
});

test("the writer checkpoints a moved head once, skips an unmoved or empty chain, and refuses a chain shorter than its checkpoint", async () => {
  const b = build();
  let events = () => b.events.get(WS) ?? [];
  const cps = checkpointStore(() => events());
  const writer = createCheckpointWriter({ store: cps.store, keys: b.keys, system: b.system, newId: () => "cp-1" });
  assert.equal(await writer.writeIfMoved(CTX), null, "empty chain");
  await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: "a" }, capturedBy: STAFF }, CTX);
  const first = await writer.writeIfMoved(CTX);
  assert.ok(first);
  assert.deepEqual([first.seq, first.headHash, first.at, first.keyId], [1, events()[0].hash, "2026-12-01T09:00:00.000Z", "k1"]);
  assert.equal(await writer.writeIfMoved(CTX), null, "head has not moved");
  assert.equal(cps.rows.length, 1);
  events = () => [];
  await assert.rejects(writer.writeIfMoved(CTX), ChainShorterThanCheckpoint);
});

test("the handler and the hourly schedule: one key per UTC hour, and the handler writes through the job's transaction", async () => {
  assert.equal(hourlyLedgerCheckpoint.queue, LEDGER_CHECKPOINT_QUEUE);
  assert.equal(hourlyLedgerCheckpoint.keyFor(new Date("2026-12-01T09:59:59Z")), "hourly:2026-12-01T09");
  assert.equal(hourlyLedgerCheckpoint.keyFor(new Date("2026-12-01T10:00:00Z")), "hourly:2026-12-01T10");
  const b = build();
  await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: "a" }, capturedBy: STAFF }, CTX);
  const cps = checkpointStore(() => b.events.get(WS) ?? []);
  const seenTx: unknown[] = [];
  const tx = { query: async () => ({ rows: [] }) };
  const h = ledgerCheckpointHandler({ keys: b.keys, storeFor: (t) => (seenTx.push(t), cps.store), context: async (_t, ws) => ({ workspaceId: ws, clockOffsetDays: 0 }), system: b.system });
  await h({ id: "j", workspaceId: WS, queue: LEDGER_CHECKPOINT_QUEUE, payload: {}, idempotencyKey: "k", attempts: 1, leaseToken: "t" }, tx);
  await h({ id: "j", workspaceId: WS, queue: LEDGER_CHECKPOINT_QUEUE, payload: {}, idempotencyKey: "k", attempts: 1, leaseToken: "t" }, tx);
  assert.equal(cps.rows.length, 1);
  assert.deepEqual(seenTx, [tx, tx]);
});

test("the export carries the checkpoints and their keys, and an untouched copy verifies with or without pinned keys", async () => {
  const { exp, keys } = await ledgerWithCheckpoints(5, [2, 4]);
  assert.deepEqual(exp.checkpoints?.map((c) => c.seq), [2, 4]);
  assert.deepEqual(Object.keys(exp.publicKeys), ["k1"]);
  assert.deepEqual(verifyLedger(exp, keys), { ok: true, keysTrusted: true });
  assert.deepEqual(verifyLedger(exp), { ok: true, keysTrusted: false });
  // An export made before checkpoints shipped still verifies.
  const { checkpoints: _c, ...old } = exp;
  assert.deepEqual(verifyLedger(old as LedgerExport, keys), { ok: true, keysTrusted: true });
});

test("a chain shorter than a checkpoint is a break at the first removed seq, in plain words", async () => {
  const { exp, keys } = await ledgerWithCheckpoints(5, [4]);
  const cut = structuredClone(exp);
  cut.events = cut.events.slice(0, 2);
  const r = verifyLedger(cut, keys);
  assert.deepEqual(r.ok ? null : [r.firstBreakSeq, r.kind, r.plain], [3, "checkpoint_truncated", "A checkpoint covers seq 1 to 4, but the copy ends at seq 2, so seq 3 to 4 were removed."]);
  const one = structuredClone(exp);
  one.events = one.events.slice(0, 3);
  const r1 = verifyLedger(one, keys);
  assert.deepEqual(r1.ok ? null : [r1.firstBreakSeq, r1.plain], [4, "A checkpoint covers seq 1 to 4, but the copy ends at seq 3, so seq 4 was removed."]);
  const none = structuredClone(exp);
  none.events = [];
  const r0 = verifyLedger(none, keys);
  assert.deepEqual(r0.ok ? null : [r0.firstBreakSeq, r0.plain], [1, "A checkpoint covers seq 1 to 4, but the copy holds no events, so seq 1 to 4 were removed."]);
  // Removing seq 5, which no checkpoint covers yet, cannot be seen: the copy says no more than it can prove.
  const tail = structuredClone(exp);
  tail.events.pop();
  assert.deepEqual(verifyLedger(tail, keys), { ok: true, keysTrusted: true });
});

test("deleting, changing or rewriting events is named at the right seq, in plain words", async () => {
  const { exp, keys } = await ledgerWithCheckpoints(5, [2, 5]);
  const del = structuredClone(exp);
  del.events.splice(2, 1);
  const d = verifyLedger(del, keys);
  assert.deepEqual(d.ok ? null : [d.firstBreakSeq, d.kind, d.plain], [3, "order", "The copy goes from seq 2 to seq 4, so seq 3 was removed. The signed checkpoint at seq 5 covers seq 1 to 5, so the removal stays provable even if the links were rebuilt."]);

  const alt = structuredClone(exp);
  alt.events[1].actor = "someone else";
  const a = verifyLedger(alt, keys);
  assert.deepEqual(a.ok ? null : [a.firstBreakSeq, a.kind, a.plain], [2, "hash", "The payload of seq 2 changed: its hash no longer matches what it records."]);

  const link = structuredClone(exp);
  link.events[3].prevHash = "c904".padEnd(64, "0");
  const l = verifyLedger(link, keys);
  assert.ok(!l.ok && l.firstBreakSeq === 4 && l.kind === "prev_hash");
  assert.match(l.ok ? "" : l.plain, /^Seq 4 expected the previous hash [0-9a-f]{4}… of seq 3 but holds c904…, so an event before it was changed or removed\.$/);

  // A forger edits seq 4 and recomputes every hash after it: only the checkpoint at seq 5 can tell, and the break lies after seq 2.
  const re = structuredClone(exp);
  re.events[3].actor = "forged";
  let prev = re.events[2].hash;
  for (let k = 3; k < re.events.length; k++) {
    re.events[k].prevHash = prev;
    re.events[k].hash = eventHash(prev, re.events[k]);
    prev = re.events[k].hash;
  }
  const f = verifyLedger(re, keys);
  assert.ok(!f.ok && f.kind === "checkpoint_mismatch" && f.firstBreakSeq === 3, JSON.stringify(f));
  assert.match(f.ok ? "" : f.plain, /^The checkpoint at seq 5 expected the hash [0-9a-f]{4}… but the copy has [0-9a-f]{4}…, so an event between seq 3 and seq 5 was changed and the chain recomputed\.$/);
});

test("a changed, foreign or malformed checkpoint is a break; the earliest finding wins", async () => {
  const { exp, keys } = await ledgerWithCheckpoints(4, [2, 4]);
  const forged = structuredClone(exp);
  forged.checkpoints![1].headHash = "00".repeat(32);
  const r = verifyLedger(forged, keys);
  assert.deepEqual(r.ok ? null : [r.firstBreakSeq, r.kind], [4, "checkpoint_signature"]);
  const foreign = structuredClone(exp);
  foreign.checkpoints![0].workspaceId = "22222222-2222-4222-8222-222222222222";
  assert.equal(verifyLedger(foreign, keys).ok, false);
  const bad = structuredClone(exp);
  (bad.checkpoints as unknown[]).push({ seq: "x" });
  const m = verifyLedger(bad, keys);
  assert.deepEqual(m.ok ? null : [m.firstBreakSeq, m.kind], [1, "checkpoint_malformed"]);
  // A changed event at seq 1 is earlier than the forged checkpoint at seq 4.
  forged.events[0].actor = "x";
  const both = verifyLedger(forged, keys);
  assert.deepEqual(both.ok ? null : [both.firstBreakSeq, both.kind], [1, "hash"]);
  // A checkpoint re-signed with another key fails against the pinned key.
  const other = createKeyService("another-master-key-not-a-secret");
  const resigned = structuredClone(exp);
  resigned.checkpoints![0].signature = signCheckpoint(resigned.checkpoints![0], other.signingKey(WS, "k1"));
  assert.equal(verifyLedger(resigned, keys).ok, false);
});

test("verifyExport checks a copy with no database: JSON text or value, and the sample ledger against the fixed sample key", async () => {
  assert.deepEqual(verifyExport("{not json"), { ok: false, brokenAt: 1, reason: "The copy is not valid JSON.", kind: "malformed" });
  assert.deepEqual(verifyExport({ nope: true }), { ok: false, brokenAt: 1, reason: "The copy is not a ledger export.", kind: "malformed" });
  // The sample ledger: signed at build time with the published sample key, then checked against it.
  const b = build();
  const keys = sampleKeys();
  const { createReceiptSigner } = await import("../../src/modules/consent/receipt/index.ts");
  const { createLedger } = await import("../../src/modules/consent/ledger/index.ts");
  const { createBasisRecorder } = await import("../../src/modules/consent/gate/basis.ts");
  const ctx = { workspaceId: SAMPLE_WORKSPACE_ID, clockOffsetDays: 0 };
  const ledger = createLedger({ store: b.store, system: b.system });
  const recorder = createBasisRecorder({ signer: createReceiptSigner({ keys, signingKeyId: SAMPLE_KEY_ID }), ledger, store: b.store, system: b.system });
  for (let i = 0; i < 3; i++) await recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: `s${i}` }, capturedBy: STAFF }, ctx);
  const cps = checkpointStore(() => b.events.get(SAMPLE_WORKSPACE_ID) ?? [], SAMPLE_KEY_ID);
  await createCheckpointWriter({ store: cps.store, keys, system: b.system }).writeIfMoved(ctx);
  const sample = await createLedgerExporter({ store: b.store, keys, checkpoints: cps.store }).export(ctx);
  const text = JSON.stringify(sample);
  const ok = verifyExport(text, { trustedPublicKeys: samplePublicKeys() });
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.keysTrusted, true);
  const tampered = JSON.parse(text);
  tampered.events.splice(1, 1);
  assert.deepEqual(verifyExport(tampered, { trustedPublicKeys: samplePublicKeys() }), { ok: false, brokenAt: 2, reason: "The copy goes from seq 1 to seq 3, so seq 2 was removed. The signed checkpoint at seq 3 covers seq 1 to 3, so the removal stays provable even if the links were rebuilt.", kind: "order" });
  // The sample key is not a real workspace's key: a real key does not verify the sample.
  assert.equal(verifyExport(text, { trustedPublicKeys: { [SAMPLE_KEY_ID]: createKeyService("real-master-key-not-a-secret").publicKey(SAMPLE_WORKSPACE_ID, SAMPLE_KEY_ID).export({ type: "spki", format: "pem" }).toString() } }).ok, false);
});

test("plainResult says what a pass proves, and checkpointView checks the signature against the workspace key", async () => {
  assert.match(plainResult({ ok: true, keysTrusted: true }).reason, /trusted signing keys/);
  assert.match(plainResult({ ok: true, keysTrusted: false }).reason, /not who signed it/);
  const { cps, b } = await ledgerWithCheckpoints(2, [2]);
  const cp = cps.rows[0];
  const v = checkpointView(cp, b.keys);
  assert.deepEqual([v?.seq, v?.headHashShort, v?.signatureValid], [2, cp.headHash.slice(0, 16), true]);
  assert.match(v?.sentence ?? "", /covers events 1 to 2/);
  assert.equal(checkpointView({ ...cp, seq: 3 }, b.keys)?.signatureValid, false);
  assert.equal(checkpointView(null, b.keys), null);
});
