// The Tamper_Lab model and the verifier's receipt-field check (CR-01 task 32.1; CR1-R39.1 to CR1-R39.5, CR1-R40.1, CR1-P6, CR1-P8,
// AC-R13.5, AC-P8, page spec D5). The answers come from the real verifier pinned to the sample key, as /api/trust/verify gives them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { verifyExport, verifyLedger, withReceiptFields } from "../../src/modules/consent/verifier/index.ts";
import { samplePublicKeys } from "../../src/modules/consent/sample-key.ts";
import { sampleLedger } from "../../src/views/sample-ledger.ts";
import {
  CLEAN_EDITS,
  LAB_TRACK_LIMIT,
  NETWORK_ANSWER,
  TAMPERED_PURPOSE,
  applyEdits,
  bannerView,
  blockLooks,
  chainBlocks,
  copySummary,
  firstBrokenIndex,
  isClean,
  labTargets,
  purposeOptions,
  readAnswer,
  sweepOrder,
  type LabAnswer,
} from "../../src/views/tamper-lab.ts";
import { PURPOSE_LABELS } from "../../src/views/approvals.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { build, CTX, PERSON, STAFF } from "./consent-fakes.ts";

const pinned = { trustedPublicKeys: samplePublicKeys() };
const ask = (copy: unknown): LabAnswer => verifyExport(copy, pinned);

test("the targets are seq 2 for the purpose and seq 3 for the delete, with the signed value first among the options", async () => {
  const s = await sampleLedger();
  const t = labTargets(s.copy);
  assert.equal(t.purposeSeq, 2);
  assert.equal(t.signedPurpose, "event_updates");
  assert.equal(t.deleteSeq, 3);
  const o = purposeOptions(t, PURPOSE_LABELS);
  assert.deepEqual(o.map((x) => [x.value, x.signed]), [["event_updates", true], [TAMPERED_PURPOSE, false], ["follow_up", false]]);
  assert.equal(o[0].label, "Signed value: Event updates (event_updates)");
  // Fewer events: the first event for the purpose, the newest for the delete; none at all without events.
  const one = { ...s.copy, events: s.copy.events.slice(0, 1) };
  assert.deepEqual([labTargets(one).purposeSeq, labTargets(one).deleteSeq], [1, 1]);
  const none = { ...s.copy, events: [] };
  assert.deepEqual(labTargets(none), { purposeSeq: null, purposeReceiptId: null, signedPurpose: null, deleteSeq: null });
  assert.deepEqual(purposeOptions(labTargets(none), PURPOSE_LABELS), []);
  // A plain export carries no receipt fields, so there is nothing to change the purpose of.
  assert.equal(labTargets(s.export).purposeSeq, null);
});

test("the purpose target is always its receipt's first event, so the break lands on the seq the label names", async () => {
  const b = build();
  const r1 = await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: "a" }, capturedBy: STAFF }, CTX);
  // Seq 2 withdraws the receipt of seq 1, so changing its purpose would break seq 1: the lab picks seq 3 instead.
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "person:x", receiptId: r1.id }, CTX);
  await b.recorder.recordCardGiven({ personId: PERSON, channel: "whatsapp", noticeVersion: "v1", personal: { name: "a" }, capturedBy: STAFF }, CTX);
  const exp = await b.exporter.export(CTX);
  const copy = withReceiptFields(exp, b.receipts.get(CTX.workspaceId) ?? []);
  const t = labTargets(copy);
  assert.equal(t.purposeSeq, 3);
  const r = verifyLedger(applyEdits(copy, { purpose: TAMPERED_PURPOSE, deleted: false }, t), { trustedPublicKeys: exp.publicKeys });
  assert.ok(!r.ok && r.firstBreakSeq === 3);
});

test("changing the purpose fails at that seq, deleting seq 3 fails at seq 3 with the checkpoint, and reset passes again (CR1-R39.3)", async () => {
  const s = await sampleLedger();
  const t = labTargets(s.copy);
  const before = JSON.stringify(s.copy);

  const clean = ask(applyEdits(s.copy, CLEAN_EDITS, t));
  assert.equal(clean.ok, true);

  const purpose = ask(applyEdits(s.copy, { purpose: TAMPERED_PURPOSE, deleted: false }, t));
  assert.deepEqual([purpose.ok, purpose.brokenAt, purpose.kind], [false, 2, "receipt_fields"]);
  assert.match(purpose.reason, /^The payload digest changed on seq 2/);

  const other = ask(applyEdits(s.copy, { purpose: "follow_up", deleted: false }, t));
  assert.deepEqual([other.ok, other.brokenAt], [false, 2], "a real purpose that was not signed fails too");

  const deleted = ask(applyEdits(s.copy, { purpose: null, deleted: true }, t));
  assert.deepEqual([deleted.ok, deleted.brokenAt, deleted.kind], [false, 3, "order"]);
  assert.equal(deleted.reason, "The copy goes from seq 2 to seq 4, so seq 3 was removed. The signed checkpoint at seq 4 covers seq 1 to 4, so the removal stays provable even if the links were rebuilt.");

  const both = ask(applyEdits(s.copy, { purpose: TAMPERED_PURPOSE, deleted: true }, t));
  assert.equal(both.brokenAt, 2, "the first break wins");

  assert.equal(ask(applyEdits(s.copy, { purpose: "event_updates", deleted: false }, t)).ok, true, "choosing the signed value again is clean");
  assert.equal(JSON.stringify(s.copy), before, "the clean copy is never changed (CR1-P8 in the browser)");
  assert.ok(isClean(CLEAN_EDITS) && !isClean({ purpose: null, deleted: true }));
});

test("deleting the newest event covered by a checkpoint is a checkpoint break (AC-P8b)", async () => {
  const s = await sampleLedger();
  const cut = { ...structuredClone(s.copy), events: s.copy.events.slice(0, 3) };
  const r = ask(cut);
  assert.deepEqual([r.ok, r.brokenAt, r.kind], [false, 4, "checkpoint_truncated"]);
  assert.equal(r.reason, "A checkpoint covers seq 1 to 4, but the copy ends at seq 3, so seq 4 was removed.");
});

test("the chain track has one block per event and the checkpoint after the event at its seq; edits are marked (CR1-R39.1, CR1-R40.1)", async () => {
  const s = await sampleLedger();
  const { blocks, hidden } = chainBlocks(s.copy, s.copy, PURPOSE_LABELS);
  assert.equal(hidden, 0);
  assert.deepEqual(blocks.map((b) => [b.kind, b.seq, b.title]), [
    ["event", 1, "Seq #1"],
    ["event", 2, "Seq #2"],
    ["event", 3, "Seq #3"],
    ["event", 4, "Seq #4"],
    ["checkpoint", 4, "Checkpoint at seq #4"],
  ]);
  assert.deepEqual(blocks.map((b) => b.action), ["Agreed", "Agreed", "Agreed", "Withdrew", "Signed chain head"]);
  assert.deepEqual(blocks.slice(0, 4).map((b) => b.purpose), ["Follow-up", "Event updates", "Follow-up", "Event updates"]);
  assert.equal(blocks[0].prevHash, s.copy.events[0].prevHash.slice(0, 16));
  assert.equal(blocks[1].hash, s.copy.events[1].hash.slice(0, 16));
  assert.equal(blocks[1].prevHash, blocks[0].hash, "each block shows the previous hash it links to");
  assert.equal(blocks[4].hash, s.checkpoint.headHash.slice(0, 16));
  assert.equal(blocks[4].prevHash, null);
  assert.ok(blocks.every((b) => !b.edited));

  const t = labTargets(s.copy);
  const edited = chainBlocks(applyEdits(s.copy, { purpose: TAMPERED_PURPOSE, deleted: true }, t), s.copy, PURPOSE_LABELS).blocks;
  assert.deepEqual(edited.map((b) => b.seq), [1, 2, 4, 4], "seq 3 is gone from the copy");
  assert.equal(edited[1].purpose, TAMPERED_PURPOSE, "an unknown purpose is shown as its raw value");
  assert.equal(edited[1].edited, true);
});

test("a long copy draws the oldest events, keeps the newest checkpoint, and says how many are not drawn", async () => {
  const b = build();
  for (let i = 0; i < LAB_TRACK_LIMIT + 5; i++) await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: `n${i}` }, capturedBy: STAFF }, CTX);
  const exp = await b.exporter.export(CTX);
  const head = exp.events[exp.events.length - 1];
  const withCp = { ...exp, checkpoints: [{ id: "c", workspaceId: exp.workspaceId, seq: head.seq, headHash: head.hash, at: head.at, keyId: "k1", signature: "00" }] };
  const { blocks, hidden } = chainBlocks(withCp, withCp, PURPOSE_LABELS);
  assert.equal(hidden, 5);
  assert.equal(blocks.filter((x) => x.kind === "event").length, LAB_TRACK_LIMIT);
  assert.deepEqual([blocks[blocks.length - 1].kind, blocks[blocks.length - 1].seq], ["checkpoint", head.seq]);
  assert.equal(blocks[0].purpose, "Purpose not in this copy", "a plain export names no purpose");
});

test("pills and broken flags follow the server's answer: at and after brokenAt broken, nothing claimed while checking", async () => {
  const s = await sampleLedger();
  const { blocks } = chainBlocks(s.copy, s.copy, PURPOSE_LABELS);
  assert.deepEqual(blockLooks(blocks, s.initial, false).map((l) => [l.broken, l.pill.tone, l.pill.text]), [
    [false, "leaf", "Signature ok"],
    [false, "leaf", "Signature ok"],
    [false, "leaf", "Signature ok"],
    [false, "leaf", "Signature ok"],
    [false, "glass", "Checkpoint"],
  ]);
  const fail: LabAnswer = { ok: false, brokenAt: 2, reason: "r", kind: "receipt_fields" };
  assert.deepEqual(blockLooks(blocks, fail, false).map((l) => [l.broken, l.pill.text]), [
    [false, "Signature ok"],
    [true, "Hash mismatch"],
    [true, "Not verified"],
    [true, "Not verified"],
    [true, "Not verified"],
  ]);
  const gap: LabAnswer = { ok: false, brokenAt: 3, reason: "r", kind: "order" };
  const afterDelete = chainBlocks(applyEdits(s.copy, { purpose: null, deleted: true }), s.copy, PURPOSE_LABELS).blocks;
  assert.deepEqual(blockLooks(afterDelete, gap, false).map((l) => l.pill.text), ["Signature ok", "Signature ok", "Link broken", "Not verified"], "seq 4 is the first block at or after seq 3");
  assert.ok(blockLooks(blocks, fail, true).every((l) => !l.broken && l.pill.text === "Checking"));
  assert.ok(blockLooks(blocks, NETWORK_ANSWER, false).every((l) => !l.broken && l.pill.text === "Not checked"), "a refused check breaks nothing");
  assert.equal(blockLooks(blocks, { ...fail, kind: "checkpoint_truncated" }, false)[1].pill.text, "Checkpoint failed");
  assert.equal(blockLooks(blocks, { ...fail, kind: undefined }, false)[1].pill.text, "Not valid");
});

test("the sweep visits every block for a pass and stops on the first broken block for a failure (CR1-R39.2)", async () => {
  const s = await sampleLedger();
  const { blocks } = chainBlocks(s.copy, s.copy, PURPOSE_LABELS);
  assert.deepEqual(sweepOrder(blocks, s.initial), [0, 1, 2, 3, 4]);
  assert.deepEqual(sweepOrder(blocks, null), [0, 1, 2, 3, 4]);
  assert.deepEqual(sweepOrder(blocks, { ok: false, brokenAt: 2, reason: "r" }), [0, 1]);
  assert.deepEqual(sweepOrder(blocks, { ok: false, brokenAt: 1, reason: "r" }), [0]);
  assert.equal(firstBrokenIndex(blocks, { ok: false, brokenAt: 99, reason: "r" }), -1, "a break past the drawn blocks marks none");
  assert.equal(firstBrokenIndex(blocks, { ok: false, brokenAt: null, reason: "r" }), -1);
});

test("the banner says passed, failed at seq #n with the reason, or checking, in plain words (D5)", async () => {
  const s = await sampleLedger();
  assert.deepEqual(bannerView(s.initial, false, s.copy), { tone: "leaf", title: "Passed: 4 chained events and the checkpoint verified", reason: s.initial.reason });
  const noCp = { ...s.copy, checkpoints: [] };
  assert.equal(bannerView({ ok: true, brokenAt: null, reason: "r" }, false, noCp).title, "Passed: every signature and hash link verified");
  assert.equal(bannerView({ ok: true, brokenAt: null, reason: "r", keysTrusted: false }, false, s.copy).title, "Passed: the copy is consistent with the keys inside it");
  assert.deepEqual(bannerView({ ok: false, brokenAt: 2, reason: "The payload digest changed on seq 2." }, false, s.copy), { tone: "coral", title: "Verification failed at seq #2", reason: "The payload digest changed on seq 2." });
  assert.deepEqual(bannerView(NETWORK_ANSWER, false, s.copy), { tone: "coral", title: "The copy was not checked", reason: NETWORK_ANSWER.reason });
  assert.equal(bannerView(s.initial, true, s.copy).title, "Checking the copy");
  assert.equal(bannerView(null, false, s.copy).title, "Not checked yet");
  const words = [bannerView(s.initial, false, s.copy), bannerView(NETWORK_ANSWER, false, s.copy), bannerView(null, true, s.copy), bannerView(null, false, s.copy)].flatMap((b) => [b.title, b.reason]);
  assert.deepEqual(checkText("src/views/tamper-lab.ts", words.join("\n")), []);
});

test("readAnswer never turns a malformed or refused response into a pass", () => {
  assert.deepEqual(readAnswer(200, { ok: true, brokenAt: null, reason: "fine", keysTrusted: true }), { ok: true, brokenAt: null, reason: "fine", keysTrusted: undefined });
  assert.equal(readAnswer(200, { ok: true, reason: "x", keysTrusted: false }).keysTrusted, false);
  assert.deepEqual(readAnswer(200, { ok: false, brokenAt: 3, reason: "gap", kind: "order" }), { ok: false, brokenAt: 3, reason: "gap", kind: "order" });
  assert.equal(readAnswer(403, { ok: true, reason: "x" }).ok, false, "only a 200 can pass");
  assert.equal(readAnswer(429, { ok: false, brokenAt: 2, reason: "slow down" }).brokenAt, null);
  assert.deepEqual(readAnswer(200, null), { ok: false, brokenAt: null, reason: NETWORK_ANSWER.reason, kind: undefined });
  assert.equal(readAnswer(200, { ok: "true", brokenAt: "2" }).ok, false);
  assert.equal(readAnswer(200, { ok: false, brokenAt: "2", reason: "x" }).brokenAt, null);
});

test("the upload summary shows only counts and hashes, never event content (AC-R12.11)", async () => {
  const s = await sampleLedger();
  const sum = copySummary(JSON.parse(JSON.stringify(s.export)));
  assert.deepEqual(sum, { events: 4, receipts: 3, headSeq: 4, headHash: s.events[3].hash.slice(0, 16), checkpoint: { seq: 4, hash: s.checkpoint.headHash.slice(0, 16) } });
  assert.equal(copySummary({ nope: true }), null);
  assert.equal(copySummary("text"), null);
  assert.deepEqual(copySummary({ events: [{ seq: 1, hash: "<img src=x onerror=alert(1)>" }] })?.headHash, "not a hash", "a non-hex value is never echoed");
});

test("text typed into the copy stays text: the model passes it through, and no trust island renders HTML (CR1-P6)", async () => {
  const s = await sampleLedger();
  const evil = "<img src=x onerror=alert(1)>";
  const copy = structuredClone(s.copy);
  const r = copy.receipts.find((x) => x.id === copy.events[0].receiptId);
  assert.ok(r?.fields);
  r.fields = { ...r.fields, purpose: evil as never };
  const block = chainBlocks(copy, s.copy, PURPOSE_LABELS).blocks[0];
  assert.equal(block.purpose, evil, "shown as the literal string, which React renders as a text node");
  assert.equal(ask(copy).brokenAt, 1);
  const dir = join(import.meta.dirname, "..", "..", "components", "trust");
  for (const f of readdirSync(dir)) {
    const src = readFileSync(join(dir, f), "utf8");
    assert.equal(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|style=\{/.test(src), false, f);
  }
  const lab = readFileSync(join(dir, "tamper-lab.tsx"), "utf8");
  assert.match(lab, /^"use client";/);
  assert.match(lab, /SWEEP_STEP_VAR/, "the sweep step comes from --sweep-step");
});

test("the verifier recomputes carried receipt fields: an edited field breaks, malformed fields break without throwing, plain exports are unchanged", async () => {
  const b = build();
  for (let i = 0; i < 3; i++) await b.recorder.recordCardGiven({ personId: PERSON, channel: "email", noticeVersion: "v1", personal: { name: `n${i}` }, capturedBy: STAFF }, CTX);
  const exp = await b.exporter.export(CTX);
  const copy = withReceiptFields(exp, b.receipts.get(CTX.workspaceId) ?? []);
  assert.deepEqual(verifyLedger(copy, { trustedPublicKeys: exp.publicKeys }), { ok: true, keysTrusted: true });
  for (const change of [
    (f: Record<string, unknown>) => (f.channel = "whatsapp"),
    (f: Record<string, unknown>) => (f.capturedAt = "2020-01-01T00:00:00.000Z"),
    (f: Record<string, unknown>) => (f.fieldHashes = {}),
    (f: Record<string, unknown>) => (f.personId = "someone-else"),
  ]) {
    const c = structuredClone(copy);
    change(c.receipts[1].fields as unknown as Record<string, unknown>);
    const r = verifyLedger(c, { trustedPublicKeys: exp.publicKeys });
    assert.ok(!r.ok && r.firstBreakSeq === 2 && r.kind === "receipt_fields", JSON.stringify(r));
  }
  for (const bad of [null, 7, "x", { purpose: { nested: [1, 2] } }]) {
    const c = structuredClone(copy) as unknown as { receipts: { fields: unknown }[] };
    c.receipts[0].fields = bad;
    const r = verifyLedger(c as never, { trustedPublicKeys: exp.publicKeys });
    assert.ok(!r.ok && r.firstBreakSeq === 1, JSON.stringify(bad));
  }
  assert.deepEqual(Object.keys(exp.receipts[0]).sort(), ["id", "keyId", "payloadDigest", "signature"], "the downloadable export stays minimal (AC-R37.8)");
});
