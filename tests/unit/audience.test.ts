// CR-02 eligibleAudience (CR2-R2.3, CR2-R27.1, CR2-P4): the reasons follow composeDraft's checks in order (erased is no_basis,
// withdrawn, minor, clear_no, no_channel, then the Consent_Gate), each person is in the result once, the filter is checked at
// the boundary, and nothing is recorded. In-memory fakes; the Postgres property test is audience-property-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AudienceFilterError, checkFilter, createAudienceReader, preGateReason, type AudienceCandidate } from "../../src/modules/consent/audience.ts";
import { MINOR_GATE_REASONS, type ConsentGate } from "../../src/modules/consent/gate/index.ts";
import type { AudienceFilter } from "../../src/modules/consent/contracts.ts";
import { build, CTX } from "./consent-fakes.ts";

const id = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;
const person = (n: number, over: Partial<AudienceCandidate> = {}): AudienceCandidate => ({
  id: id(n), name: `Person ${n}`, status: "active", minor: false, phoneE164: `+91999990${String(1000 + n)}`, email: `p${n}@example.com`, saidNo: false, ...over,
});

test("the checks before the gate give one reason each, in composeDraft's order", () => {
  assert.equal(preGateReason(person(1), "email"), null);
  assert.equal(preGateReason(person(1, { status: "erased", minor: true }), "email"), "no_basis");
  assert.equal(preGateReason(person(1, { status: "withdrawn", minor: true }), "email"), "withdrawn");
  assert.equal(preGateReason(person(1, { minor: true, saidNo: true, email: null }), "email"), "minor");
  assert.equal(preGateReason(person(1, { saidNo: true, email: null }), "email"), "clear_no");
  assert.equal(preGateReason(person(1, { email: null }), "email"), "no_channel");
  assert.equal(preGateReason(person(1, { email: null }), "whatsapp"), null);
  assert.equal(preGateReason(person(1, { phoneE164: null }), "whatsapp"), "no_channel");
});

test("eligible people pass the gate, excluded people carry the gate's reason, and each person appears once (CR2-P4)", async () => {
  const b = build();
  const ok = person(1);
  const noReceipt = person(2);
  const withdrawn = person(3);
  const minor = person(4, { minor: true });
  await b.recorder.recordSelfQr({ personId: ok.id, noticeVersion: "v1", personal: { name: ok.name }, ticks: [{ purpose: "marketing_email", channel: "email" }] }, CTX);
  await b.recorder.recordSelfQr({ personId: withdrawn.id, noticeVersion: "v1", personal: { name: withdrawn.name }, ticks: [{ purpose: "marketing_email", channel: "email" }] }, CTX);
  await b.recorder.recordWithdrawal({ personId: withdrawn.id, purpose: "marketing_email", actor: "person:x" }, CTX);
  const before = { events: (await b.store.allEvents(CTX.workspaceId)).length, receipts: (await b.store.allReceipts(CTX.workspaceId)).length };
  const asked: string[] = [];
  const gate: ConsentGate = { allow: async (a, c) => (asked.push(a.personId), b.gate.allow(a, c)) };
  const read = createAudienceReader({ source: { candidates: async () => [ok, noReceipt, withdrawn, minor, ok, person(5, { email: null })] }, gate });
  const a = await read({ purpose: "marketing_email", channel: "email" }, CTX);
  assert.deepEqual(a.eligible, [{ id: ok.id, name: ok.name }]);
  assert.deepEqual(a.excluded, [
    { personId: noReceipt.id, reason: "no_basis" },
    { personId: withdrawn.id, reason: "withdrawn" },
    { personId: minor.id, reason: "minor" },
    { personId: id(5), reason: "no_channel" },
  ]);
  assert.deepEqual(asked, [ok.id, noReceipt.id, withdrawn.id], "the gate is asked only when the earlier checks pass");
  // It records nothing.
  assert.deepEqual({ events: (await b.store.allEvents(CTX.workspaceId)).length, receipts: (await b.store.allReceipts(CTX.workspaceId)).length }, before);
});

test("a gate that refuses as a minor, or throws, excludes the person with minor or no_basis", async () => {
  const refuse = (reason: string): ConsentGate => ({ allow: async () => ({ allowed: false, reason }) });
  const source = { candidates: async () => [person(1)] };
  assert.deepEqual((await createAudienceReader({ source, gate: refuse(MINOR_GATE_REASONS.purpose) })({ purpose: "event_updates", channel: "email" }, CTX)).excluded, [{ personId: id(1), reason: "minor" }]);
  const throwing: ConsentGate = { allow: async () => Promise.reject(new Error("down")) };
  assert.deepEqual((await createAudienceReader({ source, gate: throwing })({ purpose: "event_updates", channel: "email" }, CTX)).excluded, [{ personId: id(1), reason: "no_basis" }]);
});

test("the filter is checked before any person is read", async () => {
  let read = 0;
  const reader = createAudienceReader({ source: { candidates: async () => ((read += 1), []) }, gate: build().gate });
  for (const bad of [
    { purpose: "spam", channel: "email" },
    { purpose: "follow_up", channel: "sms" },
    { purpose: "follow_up", channel: "email", eventId: "not-a-uuid" },
    { purpose: "follow_up", channel: "email", tag: "lukewarm" },
    { purpose: "follow_up", channel: "email", stage: "maybe" },
  ]) {
    await assert.rejects(reader(bad as unknown as AudienceFilter, CTX), AudienceFilterError, JSON.stringify(bad));
  }
  assert.equal(read, 0);
  assert.deepEqual(checkFilter({ purpose: "follow_up", channel: "email", eventId: "55555555-5555-4555-8555-55555555AAAA", tag: "hot", stage: "won" }), {
    purpose: "follow_up", channel: "email", eventId: "55555555-5555-4555-8555-55555555aaaa", tag: "hot", stage: "won",
  });
});

test("the gate's campaign use refuses a minor under any receipt, and changes nothing for an adult (CR2-P4)", async () => {
  const b = build();
  const p = person(1);
  await b.recorder.recordGuardianLink({ personId: p.id, channel: "email", noticeVersion: "v1", requestId: "77777777-7777-4777-8777-777777777777", guardian: { name: "Kavita Patel", relation: "parent" }, personal: { name: p.name } }, CTX);
  b.minors.add(p.id);
  assert.deepEqual(await b.gate.allow({ personId: p.id, purpose: "follow_up", channel: "email" }, CTX), { allowed: true }, "the guardian's own follow-up");
  assert.deepEqual(await b.gate.allow({ personId: p.id, purpose: "follow_up", channel: "email", use: "campaign" }, CTX), { allowed: false, reason: MINOR_GATE_REASONS.campaign });
  b.minors.delete(p.id);
  await b.recorder.recordSelfQr({ personId: p.id, noticeVersion: "v1", personal: { name: p.name }, ticks: [{ purpose: "event_updates", channel: "email" }] }, CTX);
  assert.deepEqual(await b.gate.allow({ personId: p.id, purpose: "event_updates", channel: "email", use: "campaign" }, CTX), { allowed: true });
});
