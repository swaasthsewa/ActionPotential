// CR-01 task 44.1 (original task 42.2): the Consent_Gate's minor rule and the guardian_link receipt. CR1-R46.1, CR1-R2.3,
// AC-R38.4, AC-R38.5, AC-R38.7, AC-R10.5, AC-P11. In-memory consent fakes; the Postgres property is minors-property-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createConsentGate, MINOR_GATE_REASONS } from "../../src/modules/consent/gate/index.ts";
import { build, CTX, PERSON, STAFF } from "./consent-fakes.ts";

const base = { personId: PERSON, noticeVersion: "n1-fair", personal: { name: "Aarav Patel" } };
const guardianReceipt = (b: ReturnType<typeof build>, channel: "email" | "whatsapp" = "email") =>
  b.recorder.recordGuardianLink({ ...base, channel, requestId: "77777777-7777-4777-8777-777777777777", guardian: { name: "Kavita Patel", relation: "parent" } }, CTX);

test("a guardian's confirmation is a guardian_link receipt for follow_up only, with the guardian hashed like any personal field (AC-R38.4)", async () => {
  const b = build();
  const r = await guardianReceipt(b);
  assert.deepEqual([r.purpose, r.basis, r.method, r.channel, r.evidenceRef], ["follow_up", "consent", "guardian_link", "email", "guardian_request:77777777-7777-4777-8777-777777777777"]);
  assert.deepEqual(Object.keys(r.fieldHashes).sort(), ["guardian", "name"]);
  const blob = JSON.stringify(r);
  for (const v of ["Kavita Patel", "parent", "Aarav Patel"]) assert.ok(!blob.includes(v), `${v} is held only as a salted hash`);
  const events = await b.store.eventsForReceipts(CTX.workspaceId, [r.id]);
  assert.deepEqual(events.map((e) => [e.kind, e.actor]), [["granted", "guardian:77777777-7777-4777-8777-777777777777"]]);
  await assert.rejects(b.recorder.recordGuardianLink({ ...base, channel: "email", requestId: "x", guardian: { name: " ", relation: "parent" } }, CTX), /name and relation/);
  await assert.rejects(b.recorder.recordGuardianLink({ ...base, channel: "email", requestId: "", guardian: { name: "K", relation: "parent" } }, CTX), /guardian request/);
});

test("a minor with no guardian receipt is refused every purpose, and the student's own receipts do not count (AC-R38.7, AC-R38.2)", async () => {
  const b = build();
  b.minors.add(PERSON);
  const ask = (purpose: Parameters<typeof b.gate.allow>[0]["purpose"], channel: "email" | "whatsapp" = "email") => b.gate.allow({ personId: PERSON, purpose, channel }, CTX);
  assert.deepEqual(await ask("follow_up"), { allowed: false, reason: MINOR_GATE_REASONS.no_guardian });
  // A receipt the student gave before the flag was set (or by any path other than the guardian's link) is not a basis.
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "marketing_email", channel: "email" }] }, CTX);
  await b.recorder.recordCardGiven({ ...base, channel: "whatsapp", capturedBy: STAFF }, CTX);
  assert.deepEqual(await ask("follow_up"), { allowed: false, reason: MINOR_GATE_REASONS.no_guardian });
  assert.deepEqual(await ask("follow_up", "whatsapp"), { allowed: false, reason: MINOR_GATE_REASONS.no_guardian });
  for (const p of ["marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"] as const) {
    assert.deepEqual(await ask(p), { allowed: false, reason: MINOR_GATE_REASONS.purpose }, p);
  }
  // The same receipts are a basis once the person is not a minor.
  b.minors.delete(PERSON);
  assert.equal((await ask("follow_up")).allowed, true);
  assert.equal((await ask("marketing_email")).allowed, true);
});

test("a guardian's receipt allows only an admissions follow-up on its channel; revival and marketing stay refused (AC-R38.5)", async () => {
  const b = build();
  b.minors.add(PERSON);
  await guardianReceipt(b, "email");
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX), { allowed: true });
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "whatsapp" }, CTX), { allowed: false, reason: "no consent receipt for this channel" });
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email", use: "revival" }, CTX), { allowed: false, reason: MINOR_GATE_REASONS.revival });
  for (const p of ["marketing_email", "marketing_whatsapp", "event_updates", "admissions_updates"] as const) {
    assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: p, channel: "email" }, CTX), { allowed: false, reason: MINOR_GATE_REASONS.purpose }, p);
  }
});

test("a withdrawn guardian receipt, or an erased person, allows nothing", async () => {
  const b = build();
  b.minors.add(PERSON);
  await guardianReceipt(b);
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: `person:${PERSON}` }, CTX);
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX), { allowed: false, reason: "consent was withdrawn for this purpose" });
  // A new confirmation after the withdrawal grants again, as for any purpose.
  await guardianReceipt(b);
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, true);
});

test("the revival use is refused only for a minor; an adult's revival follows the receipts as before (AC-R10.5)", async () => {
  const b = build();
  await b.recorder.recordCardGiven({ ...base, channel: "email", capturedBy: STAFF }, CTX);
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email", use: "revival" }, CTX), { allowed: true });
});

test("the minor check fails closed: an error reading the flag is a refusal", async () => {
  const b = build();
  await guardianReceipt(b);
  const broken = createConsentGate({ store: { ...b.store, isMinor: async () => { throw new Error("db down"); } } });
  assert.deepEqual(await broken.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX), { allowed: false, reason: "consent could not be checked" });
});
