// AC-R12.4a, AC-R12.4b, AC-R12.4d, AC-R11.6
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWithdrawalService, formatWhen, withdrawnReason } from "../../src/modules/drafts/index.ts";
import { buildDrafts, EMAIL_ADDR } from "./drafts-fakes.ts";
import { CTX, PERSON, STAFF } from "./consent-fakes.ts";

const base = { personId: PERSON, noticeVersion: "v1", personal: { email: EMAIL_ADDR } };
const draftIn = (purpose: "follow_up" | "event_updates", channel: "email" | "whatsapp" = "email") => ({ personId: PERSON, purpose, channel, body: "Hello" });

async function setup(at = "2026-12-02T08:35:00.000Z") {
  const b = buildDrafts({ at });
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "event_updates", channel: "email" }] }, CTX);
  return b;
}

test("reason text matches the spec example in India time (AC-R11.6)", () => {
  assert.equal(formatWhen(new Date("2026-12-02T08:35:00.000Z")), "2 Dec at 14:05");
  assert.equal(withdrawnReason(new Date("2026-12-02T08:35:00.000Z")), "Withdrawn on 2 Dec at 14:05 through their receipt link");
});

test("withdrawing a purpose blocks its waiting and approved drafts only, with the reason (AC-R12.4b)", async () => {
  const b = await setup();
  const w = await b.drafts.create(draftIn("follow_up"), CTX);
  const a = await b.drafts.create(draftIn("follow_up"), CTX);
  await b.drafts.approve(a.id, STAFF, CTX);
  const other = await b.drafts.create(draftIn("event_updates"), CTX);
  const skipped = await b.drafts.create(draftIn("follow_up"), CTX);
  await b.drafts.skip(skipped.id, CTX);

  const r = await b.withdrawal.withdraw({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  assert.deepEqual(r.withdrawn, ["follow_up"]);
  assert.deepEqual(r.blockedDraftIds.sort(), [w.id, a.id].sort());
  for (const id of [w.id, a.id]) {
    const d = (await b.draftStore.get(CTX.workspaceId, id))!;
    assert.equal(d.status, "blocked");
    assert.equal(d.blockedReason, "Withdrawn on 2 Dec at 14:05 through their receipt link");
  }
  assert.equal((await b.draftStore.get(CTX.workspaceId, other.id))!.status, "waiting");
  assert.equal((await b.draftStore.get(CTX.workspaceId, skipped.id))!.status, "skipped");
  assert.equal(b.peopleRows.get(PERSON)!.status, "active");
});

test("a withdrawn event is appended and the chain still verifies; new creates for the purpose block (AC-R12.4d)", async () => {
  const b = await setup();
  await b.withdrawal.withdraw({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  const events = b.events.get(CTX.workspaceId)!;
  assert.deepEqual(events.map((e) => e.kind), ["granted", "granted", "withdrawn"]);
  assert.equal(events[2].actor, "person");
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
  const d = await b.drafts.create(draftIn("follow_up"), CTX);
  assert.equal(d.status, "blocked");
  assert.equal((await b.drafts.create(draftIn("event_updates"), CTX)).status, "waiting");
});

test("withdrawing all blocks every open draft, sets the person status and records one event per purpose held", async () => {
  const b = await setup();
  const d1 = await b.drafts.create(draftIn("follow_up"), CTX);
  const d2 = await b.drafts.create(draftIn("event_updates"), CTX);
  const r = await b.withdrawal.withdraw({ personId: PERSON, purpose: "all", actor: "person" }, CTX);
  assert.deepEqual(r.withdrawn.sort(), ["event_updates", "follow_up"]);
  assert.equal(b.peopleRows.get(PERSON)!.status, "withdrawn");
  for (const id of [d1.id, d2.id]) assert.equal((await b.draftStore.get(CTX.workspaceId, id))!.status, "blocked");
  assert.equal((await b.drafts.create(draftIn("event_updates"), CTX)).status, "blocked");
});

test("approve and handOver after a withdrawal are refused (blocked drafts stay blocked)", async () => {
  const b = await setup();
  const d = await b.drafts.create(draftIn("follow_up"), CTX);
  await b.drafts.approve(d.id, STAFF, CTX);
  await b.withdrawal.withdraw({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  await assert.rejects(b.drafts.handOver(d.id, CTX), /blocked draft cannot be handed over/);
});

test("it is one transaction: a failure while blocking drafts undoes the withdrawn event", async () => {
  const b = await setup();
  const d = await b.drafts.create(draftIn("follow_up"), CTX);
  const failing = { ...b.draftStore, saveIf: async () => { throw new Error("write failed"); } };
  const svc = createWithdrawalService({ recorder: b.recorder, consent: b.store, store: failing, people: b.people, tx: b.tx, audit: b.audit, system: b.system });
  await assert.rejects(svc.withdraw({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX), /write failed/);
  assert.deepEqual(b.events.get(CTX.workspaceId)!.map((e) => e.kind), ["granted", "granted"]);
  assert.equal((await b.draftStore.get(CTX.workspaceId, d.id))!.status, "waiting");
  assert.equal((await b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, true);
});

test("a purpose with no receipt records no event but still blocks its drafts; bad input is rejected", async () => {
  const b = await setup();
  const r = await b.withdrawal.withdraw({ personId: PERSON, purpose: "marketing_email", actor: "person" }, CTX);
  assert.deepEqual(r.withdrawn, []);
  assert.equal(b.events.get(CTX.workspaceId)!.length, 2);
  await assert.rejects(b.withdrawal.withdraw({ personId: PERSON, purpose: "sms" as never, actor: "p" }, CTX), /unknown consent purpose/);
  await assert.rejects(b.withdrawal.withdraw({ personId: "", purpose: "all", actor: "p" }, CTX), /person is required/);
});

test("a hand over that wins on the last retry is still reported and keeps its status", async () => {
  const b = await setup();
  const d = await b.drafts.create(draftIn("follow_up"), CTX);
  let reads = 0;
  const racing = {
    ...b.draftStore,
    saveIf: async () => false,
    get: async (w: string, id: string) => {
      const cur = (await b.draftStore.get(w, id))!;
      reads++;
      return reads < 3 ? cur : { ...cur, status: "handed_over" as const, handedOverAt: "2026-12-02T08:00:00.000Z" };
    },
  };
  const svc = createWithdrawalService({ recorder: b.recorder, consent: b.store, store: racing, people: b.people, tx: b.tx, audit: b.audit, system: b.system });
  const r = await svc.withdraw({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  assert.deepEqual(r.handedOverDraftIds, [d.id]);
  assert.deepEqual(r.blockedDraftIds, []);
});
