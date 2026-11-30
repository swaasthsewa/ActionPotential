// AC-R36.1, AC-R36.3, AC-R36.4, AC-R36.5, AC-R36.7, AC-R36.8, AC-R36.9, AC-R36.13, AC-R12.1, AC-R12.4d
import { test } from "node:test";
import assert from "node:assert/strict";
import { createConsentGate } from "../../src/modules/consent/gate/index.ts";
import { createLedger } from "../../src/modules/consent/ledger/index.ts";
import { createBasisRecorder } from "../../src/modules/consent/gate/basis.ts";
import { build, CTX, PERSON, STAFF } from "./consent-fakes.ts";

const base = { personId: PERSON, noticeVersion: "v1", personal: { email: "a@example.com" } };

test("no receipt: denied with a reason (AC-R36.8)", async () => {
  const b = build();
  const d = await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX);
  assert.ok(!d.allowed && d.reason.length > 0);
});

test("self_qr records exactly the ticked purposes and channels (AC-R36.1, AC-R36.13)", async () => {
  const b = build();
  const rs = await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "follow_up", channel: "email" }, { purpose: "event_updates", channel: "whatsapp" }] }, CTX);
  assert.equal(rs.length, 2);
  assert.ok(rs.every((r) => r.basis === "consent" && r.method === "self_qr"));
  const ok = (purpose: never, channel: never) => b.gate.allow({ personId: PERSON, purpose, channel }, CTX);
  assert.deepEqual(await ok("follow_up" as never, "email" as never), { allowed: true });
  assert.deepEqual(await ok("event_updates" as never, "whatsapp" as never), { allowed: true });
  assert.equal((await ok("follow_up" as never, "whatsapp" as never)).allowed, false);
  assert.equal((await ok("event_updates" as never, "email" as never)).allowed, false);
  assert.equal((await ok("marketing_email" as never, "email" as never)).allowed, false);
  assert.equal((await b.recorder.recordSelfQr({ ...base, ticks: [] }, CTX)).length, 0);
});

test("self_qr is all-or-nothing: a failure on the second receipt leaves none and the chain intact (AC-R36.1)", async () => {
  const b = build();
  let inserts = 0;
  const flaky = {
    ...b.store,
    withLock: (ws: string, fn: Parameters<typeof b.store.withLock>[1]) =>
      b.store.withLock(ws, (tx) =>
        fn({
          ...tx,
          insertReceipt: async (r) => {
            if (++inserts === 2) throw new Error("disk full");
            await tx.insertReceipt(r);
          },
        }),
      ),
  } as typeof b.store;
  const ledger = createLedger({ store: flaky, system: b.system });
  const recorder = createBasisRecorder({ signer: b.signer, ledger, store: flaky, system: b.system });
  const ticks = [{ purpose: "follow_up" as const, channel: "email" as const }, { purpose: "event_updates" as const, channel: "email" as const }];
  await assert.rejects(recorder.recordSelfQr({ ...base, ticks }, CTX), /disk full/);
  assert.equal(b.receipts.get(CTX.workspaceId)?.length ?? 0, 0);
  assert.equal(b.events.get(CTX.workspaceId)?.length ?? 0, 0);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, false);
  // The next attempt succeeds from a clean chain.
  assert.equal((await recorder.recordSelfQr({ ...base, ticks }, CTX)).length, 2);
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
});

test("card_given allows follow_up only, on its channel (AC-R36.3)", async () => {
  const b = build();
  const r = await b.recorder.recordCardGiven({ ...base, channel: "email", capturedBy: STAFF }, CTX);
  assert.equal(r.basis, "voluntary_provision");
  assert.equal(r.method, "card_given");
  assert.equal(r.purpose, "follow_up");
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, true);
  const wrongPurpose = await b.gate.allow({ personId: PERSON, purpose: "event_updates", channel: "email" }, CTX);
  assert.ok(!wrongPurpose.allowed && wrongPurpose.reason.length > 0);
  const wrongChannel = await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "whatsapp" }, CTX);
  assert.ok(!wrongChannel.allowed && wrongChannel.reason.length > 0);
});

test("staff_verbal allows event_updates only and records the staff member and time (AC-R36.4)", async () => {
  const b = build();
  const r = await b.recorder.recordStaffVerbal({ ...base, channel: "whatsapp", capturedBy: STAFF }, CTX);
  assert.equal(r.basis, "consent");
  assert.equal(r.method, "staff_verbal");
  assert.equal(r.purpose, "event_updates");
  assert.equal(r.capturedBy, STAFF);
  assert.equal(r.capturedAt, "2026-12-01T09:00:00.000Z");
  assert.equal(b.events.get(CTX.workspaceId)![0].actor, `staff:${STAFF}`);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "event_updates", channel: "whatsapp" }, CTX)).allowed, true);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "whatsapp" }, CTX)).allowed, false);
  await assert.rejects(b.recorder.recordStaffVerbal({ ...base, channel: "whatsapp", capturedBy: "" }, CTX));
});

test("not asked records nothing and the gate stays closed (AC-R36.5)", async () => {
  const b = build();
  assert.equal(b.recorder.recordNotAsked(), null);
  assert.equal(b.receipts.size, 0);
  assert.equal(b.events.size, 0);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, false);
});

test("an imported conversation allows follow_up on that channel only, keeping the subject hashed (AC-R36.7)", async () => {
  const b = build();
  const r = await b.recorder.recordImportedConversation({ ...base, channel: "email", conversationRef: "mbox:42", subject: "Stall booking", capturedBy: STAFF }, CTX);
  assert.equal(r.method, "import_existing_conversation");
  assert.equal(r.basis, "voluntary_provision");
  assert.equal(r.purpose, "follow_up");
  assert.equal(r.evidenceRef, "mbox:42");
  assert.ok(r.fieldHashes.subject && !JSON.stringify(r).includes("Stall booking"));
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, true);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "whatsapp" }, CTX)).allowed, false);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "marketing_email", channel: "email" }, CTX)).allowed, false);
});

test("each receipt is appended to the ledger and the ledger verifies (AC-R12.1)", async () => {
  const b = build();
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "event_updates", channel: "email" }] }, CTX);
  await b.recorder.recordCardGiven({ ...base, personId: "55555555-5555-4555-8555-555555555555", channel: "email", capturedBy: STAFF }, CTX);
  assert.equal(b.events.get(CTX.workspaceId)!.length, 3);
  assert.equal(b.receipts.get(CTX.workspaceId)!.length, 3);
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
});

test("after withdrawal the gate refuses with a reason, other purposes stay allowed, and a new grant reopens (AC-R12.4d)", async () => {
  const b = build();
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "follow_up", channel: "whatsapp" }, { purpose: "event_updates", channel: "email" }] }, CTX);
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: `person:${PERSON}` }, CTX);
  for (const channel of ["email", "whatsapp"] as const) {
    const d = await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel }, CTX);
    assert.ok(!d.allowed && /withdrawn/.test(d.reason));
  }
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "event_updates", channel: "email" }, CTX)).allowed, true);
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }] }, CTX);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, true);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "whatsapp" }, CTX)).allowed, false);
});

test("withdrawing with no receipt fails", async () => {
  const b = build();
  await assert.rejects(b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "x" }, CTX));
});

test("other people and other workspaces are not covered", async () => {
  const b = build();
  await b.recorder.recordCardGiven({ ...base, channel: "email", capturedBy: STAFF }, CTX);
  assert.equal((await b.gate.allow({ personId: "55555555-5555-4555-8555-555555555555", purpose: "follow_up", channel: "email" }, CTX)).allowed, false);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, { workspaceId: "22222222-2222-4222-8222-222222222222" })).allowed, false);
});

test("fails closed: a store error, or missing arguments, deny with a reason (AC-R36.9)", async () => {
  const b = build();
  const broken = createConsentGate({ store: { ...b.store, receiptsForPerson: async () => { throw new Error("db down"); } } });
  const d = await broken.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX);
  assert.ok(!d.allowed && d.reason.length > 0);
  const m = await b.gate.allow({ personId: "", purpose: "follow_up", channel: "email" }, CTX);
  assert.equal(m.allowed, false);
});

test("a receipt without a granted event does not count", async () => {
  const b = build();
  const r = b.signer.buildAndSign({ workspaceId: CTX.workspaceId, personId: PERSON, purpose: "follow_up", channel: "email", basis: "consent", method: "self_qr", noticeVersion: "v1", capturedAt: new Date(0), personal: {} }, CTX);
  await b.store.withLock(CTX.workspaceId, async (tx) => tx.insertReceipt(r));
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, false);
});
