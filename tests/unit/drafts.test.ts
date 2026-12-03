// AC-R11.2a, AC-R11.2b, AC-R11.3, AC-R11.5, AC-R11.10, AC-R36.6, AC-R36.10, AC-R39.1 to AC-R39.4
import { test } from "node:test";
import assert from "node:assert/strict";
import { mailtoLink, whatsappLink, WHATSAPP_REMINDER, HANDED_OVER_LABEL } from "../../src/modules/drafts/index.ts";
import { buildDrafts, EMAIL_ADDR, PHONE } from "./drafts-fakes.ts";
import { CTX, PERSON, STAFF } from "./consent-fakes.ts";

const base = { personId: PERSON, noticeVersion: "v1", personal: { email: EMAIL_ADDR } };
const input = (channel: "email" | "whatsapp", body = "Hi Asha, great to meet you.") => ({ personId: PERSON, purpose: "follow_up" as const, channel, body });

async function withConsent(channel: "email" | "whatsapp" = "whatsapp") {
  const b = buildDrafts();
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel }] }, CTX);
  return b;
}

test("create calls the gate and sets waiting when allowed (AC-R36.10)", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  assert.equal(d.status, "waiting");
  assert.equal(d.blockedReason, null);
  assert.deepEqual(b.gateCalls, [{ personId: PERSON, purpose: "follow_up", channel: "whatsapp", allowed: true }]);
});

test("create blocks with the plain gate reason when consent is missing", async () => {
  const b = buildDrafts();
  const d = await b.drafts.create(input("email"), CTX);
  assert.equal(d.status, "blocked");
  assert.equal(d.blockedReason, "no consent receipt for this purpose");
  const other = await withConsent("email");
  const wrongChannel = await other.drafts.create(input("whatsapp"), CTX);
  assert.equal(wrongChannel.status, "blocked");
});

test("a failing gate blocks and never allows (fail closed)", async () => {
  const b = await withConsent();
  const svc = (await import("../../src/modules/drafts/index.ts")).createDraftService({
    gate: { allow: async () => { throw new Error("db down"); } },
    store: b.draftStore, people: b.people, consent: b.store,
    senderIdentity: async () => "Asha Traders", receiptLink: async () => "https://x/r", system: b.system,
  });
  const d = await svc.create(input("whatsapp"), CTX);
  assert.equal(d.status, "blocked");
  assert.equal(d.blockedReason, "consent could not be checked");
});

test("rejects other channels, empty text and a missing person", async () => {
  const b = await withConsent();
  await assert.rejects(b.drafts.create({ ...input("whatsapp"), channel: "sms" as never }, CTX), /WhatsApp or email only/);
  await assert.rejects(b.drafts.create({ ...input("whatsapp"), channel: "call" as never }, CTX), /WhatsApp or email only/);
  await assert.rejects(b.drafts.create(input("whatsapp", "  "), CTX), /some text/);
  await assert.rejects(b.drafts.create({ ...input("whatsapp"), personId: "" }, CTX), /one person/);
  await assert.rejects(b.drafts.create({ ...input("whatsapp"), personId: "55555555-5555-4555-8555-555555555555" }, CTX), /person not found/);
});

test("every message holds the stop line linked to the receipt page; email holds the sender identity", async () => {
  const b = buildDrafts();
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }, { purpose: "follow_up", channel: "whatsapp" }] }, CTX);
  const wa = await b.drafts.create(input("whatsapp"), CTX);
  const em = await b.drafts.create(input("email"), CTX);
  for (const d of [wa, em]) {
    assert.match(d.body, /To stop further messages, open your receipt and withdraw: https:\/\/app\.example\/c\/r\/tok123-3333/);
    assert.ok(d.body.startsWith("Hi Asha, great to meet you."));
  }
  assert.match(em.body, /Sent by Asha Traders\./);
  assert.doesNotMatch(wa.body, /Sent by/);
  assert.equal(em.subject, "A note from Asha Traders");
  assert.equal(wa.subject, null);
});

test("the first draft for a staff_verbal basis also carries the receipt link, later ones do not (AC-R36.6)", async () => {
  const b = buildDrafts();
  await b.recorder.recordStaffVerbal({ ...base, channel: "whatsapp", capturedBy: STAFF }, CTX);
  const first = await b.drafts.create({ ...input("whatsapp"), purpose: "event_updates" }, CTX);
  assert.match(first.body, /Your signed receipt: https:\/\/app\.example\/c\/r\/tok123-3333/);
  const second = await b.drafts.create({ ...input("whatsapp"), purpose: "event_updates" }, CTX);
  assert.doesNotMatch(second.body, /Your signed receipt/);
  assert.match(second.body, /To stop further messages/);
  const c = await withConsent();
  assert.doesNotMatch((await c.drafts.create(input("whatsapp"), CTX)).body, /Your signed receipt/);
});

test("approve checks the gate again and blocks if consent was withdrawn meanwhile (AC-R11.2a)", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  b.gateCalls.length = 0;
  const ok = await b.drafts.approve(d.id, STAFF, CTX);
  assert.ok(ok.ok && ok.draft.status === "approved" && ok.draft.approvedBy === STAFF);
  assert.equal(b.gateCalls.length, 1);

  const e = await b.drafts.create(input("whatsapp"), CTX);
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  b.gateCalls.length = 0;
  const r = await b.drafts.approve(e.id, STAFF, CTX);
  assert.ok(!r.ok && r.draft.status === "blocked" && r.reason === "consent was withdrawn for this purpose");
  assert.equal(b.gateCalls.length, 1);
  await assert.rejects(b.drafts.approve(e.id, STAFF, CTX), /blocked draft cannot be approved/);
});

test("handOver builds a wa.me link, records handed_over with the clock time and sends nothing (AC-R11.2b, AC-R11.3, AC-R11.5)", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  await assert.rejects(b.drafts.handOver(d.id, CTX), /waiting draft cannot be handed over/);
  await b.drafts.approve(d.id, STAFF, CTX);
  b.gateCalls.length = 0;
  const h = await b.drafts.handOver(d.id, { ...CTX, clockOffsetDays: 2 });
  assert.ok(h.ok);
  assert.equal(b.gateCalls.length, 1, "gate called on hand-over (AC-R36.10)");
  assert.ok(h.link.startsWith("https://wa.me/919876543210?text="));
  const text = decodeURIComponent(h.link.split("?text=")[1]);
  assert.equal(text, h.draft.body);
  assert.equal(h.draft.status, "handed_over");
  assert.equal(h.draft.handedOverAt, "2026-12-03T09:00:00.000Z");
  assert.equal(h.label, HANDED_OVER_LABEL);
  assert.match(h.label, /^Handed over/);
  assert.equal(h.policyReminder, WHATSAPP_REMINDER);
  // A handed over draft cannot be handed over again.
  await assert.rejects(b.drafts.handOver(d.id, CTX), /handed_over draft cannot be handed over/);
});

test("handOver builds a mailto link with subject and body and no reminder", async () => {
  const b = await withConsent("email");
  const d = await b.drafts.create({ ...input("email", "Hello\nSecond line & more"), subject: "Our chat" }, CTX);
  await b.drafts.approve(d.id, STAFF, CTX);
  const h = await b.drafts.handOver(d.id, CTX);
  assert.ok(h.ok && h.link.startsWith("mailto:asha@example.com?subject=Our%20chat&body="));
  assert.equal(decodeURIComponent(h.link.split("&body=")[1]), h.draft.body);
  assert.match(h.link, /%0A/);
  assert.equal(h.policyReminder, null);
});

test("handOver re-checks the gate and blocks without a link when consent was withdrawn (AC-R36.10)", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  await b.drafts.approve(d.id, STAFF, CTX);
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: "person" }, CTX);
  const h = await b.drafts.handOver(d.id, CTX);
  assert.ok(!h.ok && h.draft.status === "blocked" && h.draft.handedOverAt === null);
});

test("handOver needs the contact detail for the channel", async () => {
  const b = buildDrafts({ people: [{ id: PERSON, status: "active", phoneE164: null, email: null }] });
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "whatsapp" }] }, CTX);
  const d = await b.drafts.create(input("whatsapp"), CTX);
  await b.drafts.approve(d.id, STAFF, CTX);
  await assert.rejects(b.drafts.handOver(d.id, CTX), /no WhatsApp number/);
  assert.equal((await b.draftStore.get(CTX.workspaceId, d.id))?.status, "approved");
});

test("link construction validates and encodes", () => {
  assert.equal(whatsappLink(PHONE, "a b&c=d?é"), `https://wa.me/919876543210?text=${encodeURIComponent("a b&c=d?é")}`);
  assert.throws(() => whatsappLink("9876543210", "x"), /E\.164/);
  assert.throws(() => whatsappLink("+0123", "x"), /E\.164/);
  assert.throws(() => mailtoLink("a@b.com\nBcc: x@y.com", "s", "t"), /not valid/);
  assert.equal(mailtoLink("a@b.com", "x\r\nBcc: y", "t"), "mailto:a@b.com?subject=x%20Bcc%3A%20y&body=t");
});

test("edit rebuilds the footer, returns to waiting after a gate check, and skip works", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  await b.drafts.approve(d.id, STAFF, CTX);
  const e = await b.drafts.edit(d.id, { body: "Edited text" }, CTX);
  assert.ok(e.ok && e.draft.status === "waiting" && e.draft.approvedBy === null);
  assert.ok(e.draft.body.startsWith("Edited text\n\n---\n"));
  assert.match(e.draft.body, /To stop further messages/);
  // Pasting a message that already ends with a footer does not duplicate it.
  const again = await b.drafts.edit(d.id, { body: e.draft.body }, CTX);
  assert.ok(again.ok);
  assert.equal(again.draft.body.split("To stop further messages").length, 2);
  const s = await b.drafts.skip(d.id, CTX);
  assert.equal(s.status, "skipped");
  await assert.rejects(b.drafts.approve(d.id, STAFF, CTX), /skipped draft cannot be approved/);
});

test("the service has no send operation and the module imports no network client", async () => {
  const b = await withConsent();
  // CR2-P2: createIfAllowed is composeDraft's write; it stores a waiting draft or nothing, and sends nothing either way.
  assert.deepEqual(Object.keys(b.drafts).sort(), ["approve", "create", "createIfAllowed", "edit", "handOver", "skip"]);
  const { readFileSync } = await import("node:fs");
  for (const f of ["index.ts", "compose.ts", "compose-pg.ts", "contracts.ts", "pg-store.ts"]) {
    const src = readFileSync(new URL(`../../src/modules/drafts/${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /fetch\(|node:http|node:https|node:net|smtp|nodemailer/i, f);
  }
});

test("an erased person's draft is blocked", async () => {
  const b = buildDrafts({ people: [{ id: PERSON, status: "erased", phoneE164: null, email: null }] });
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "follow_up", channel: "email" }] }, CTX);
  const d = await b.drafts.create(input("email"), CTX);
  assert.equal(d.status, "blocked");
});

test("user text after a --- line is kept in create and edit", async () => {
  const b = await withConsent();
  const text = "Hi Asha.\n\n---\nP.S. see you Friday.";
  const d = await b.drafts.create(input("whatsapp", text), CTX);
  assert.ok(d.body.startsWith(`${text}\n\n---\n`));
  const e = await b.drafts.edit(d.id, { body: `${text}\nMore.` }, CTX);
  assert.ok(e.ok && e.draft.body.startsWith(`${text}\nMore.\n\n---\n`));
  const round = await b.drafts.edit(d.id, { body: e.draft.body }, CTX);
  assert.ok(round.ok);
  assert.equal(round.draft.body.split("To stop further messages").length, 2);
});

test("approve and handOver lose to a withdrawal that lands after their gate check", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  // Withdrawal commits between the gate read and the write.
  const origAllow = b.gate.allow;
  let raced = false;
  const racing = { ...b.draftStore };
  const winner = b.draftRows;
  const hit = async () => {
    if (raced) return;
    raced = true;
    winner.set(d.id, { ...winner.get(d.id)!, status: "blocked", blockedReason: "Withdrawn" });
  };
  const store = { ...racing, saveIf: async (x: never, s: never, a: never) => { await hit(); return racing.saveIf(x, s, a); } };
  const svc = (await import("../../src/modules/drafts/index.ts")).createDraftService({
    gate: { allow: origAllow }, store, people: b.people, consent: b.store,
    senderIdentity: async () => "Asha Traders", receiptLink: async () => "https://x/r", system: b.system,
  });
  const r = await svc.approve(d.id, STAFF, CTX);
  assert.equal(r.ok, false);
  assert.equal(r.draft.status, "blocked");
  assert.equal((await b.draftStore.get(CTX.workspaceId, d.id))!.status, "blocked");

  // Same for handOver on an approved draft.
  const d2 = await b.drafts.create(input("whatsapp"), CTX);
  await b.drafts.approve(d2.id, STAFF, CTX);
  raced = false;
  winner.set(d2.id, { ...winner.get(d2.id)! });
  const hit2 = async () => { winner.set(d2.id, { ...winner.get(d2.id)!, status: "blocked", blockedReason: "Withdrawn" }); };
  const store2 = { ...racing, saveIf: async (x: never, s: never, a: never) => { await hit2(); return racing.saveIf(x, s, a); } };
  const svc2 = (await import("../../src/modules/drafts/index.ts")).createDraftService({
    gate: { allow: origAllow }, store: store2, people: b.people, consent: b.store,
    senderIdentity: async () => "Asha Traders", receiptLink: async () => "https://x/r", system: b.system,
  });
  const h = await svc2.handOver(d2.id, CTX);
  assert.equal(h.ok, false);
  assert.equal((await b.draftStore.get(CTX.workspaceId, d2.id))!.status, "blocked");
});

async function racingWithdrawal(mutate: (rows: Map<string, import("../../src/modules/drafts/index.ts").Draft>, id: string) => void, status: "approve" | "waiting") {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  if (status === "approve") await b.drafts.approve(d.id, STAFF, CTX);
  let hit = false;
  const store = {
    ...b.draftStore,
    saveIf: async (x: never, s: never, a: never) => {
      if (!hit) {
        hit = true;
        mutate(b.draftRows, d.id);
      }
      return b.draftStore.saveIf(x, s, a);
    },
  };
  const r = await b.makeWithdrawal(store).withdraw({ personId: PERSON, purpose: "all", actor: PERSON }, CTX);
  return { b, d, r };
}

test("withdrawal keeps a draft that a hand over reached first as handed_over with its time", async () => {
  const { b, d, r } = await racingWithdrawal((rows, id) => rows.set(id, { ...rows.get(id)!, status: "handed_over", handedOverAt: "2026-12-01T10:00:00.000Z" }), "approve");
  const row = (await b.draftStore.get(CTX.workspaceId, d.id))!;
  assert.equal(row.status, "handed_over");
  assert.equal(row.handedOverAt, "2026-12-01T10:00:00.000Z");
  assert.deepEqual(r.blockedDraftIds, []);
  assert.deepEqual(r.handedOverDraftIds, [d.id]);
});

test("withdrawal retries when a draft moved from waiting to approved and then blocks it", async () => {
  const { b, d, r } = await racingWithdrawal((rows, id) => rows.set(id, { ...rows.get(id)!, status: "approved", approvedBy: STAFF }), "waiting");
  assert.equal((await b.draftStore.get(CTX.workspaceId, d.id))!.status, "blocked");
  assert.deepEqual(r.blockedDraftIds, [d.id]);
});

test("withdrawal gives up loudly when a draft keeps changing", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  const store = { ...b.draftStore, saveIf: async () => { b.draftRows.set(d.id, { ...b.draftRows.get(d.id)!, approvedBy: String(Math.random()) }); return false; } };
  await assert.rejects(b.makeWithdrawal(store).withdraw({ personId: PERSON, purpose: "all", actor: PERSON }, CTX), /kept changing/);
});

test("a lost race while blocking returns the changed-draft reason, not the gate reason", async () => {
  const b = await withConsent();
  const mod = await import("../../src/modules/drafts/index.ts");
  const d = await b.drafts.create(input("whatsapp"), CTX);
  const store = { ...b.draftStore, saveIf: async (x: never, s: never, a: never) => { b.draftRows.set(d.id, { ...b.draftRows.get(d.id)!, status: "approved", approvedBy: STAFF }); return b.draftStore.saveIf(x, s, a); } };
  const svc = mod.createDraftService({
    gate: { allow: async () => ({ allowed: false, reason: "no consent" }) as never }, store, people: b.people, consent: b.store,
    senderIdentity: async () => "Asha Traders", receiptLink: async () => "https://x/r", system: b.system,
  });
  const r = await svc.approve(d.id, STAFF, CTX);
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.reason === mod.CHANGED_REASON);
  assert.equal(r.draft.status, "approved");
});

test("edit strips a retyped footer line by line so no second footer is added", async () => {
  const b = await withConsent();
  const d = await b.drafts.create(input("whatsapp"), CTX);
  const stop = d.body.split("\n").pop()!;
  const e = await b.drafts.edit(d.id, { body: `New text.\n\n${stop}` }, CTX);
  assert.ok(e.ok);
  assert.equal(e.draft.body.split("To stop further messages").length, 2);
  assert.ok(e.draft.body.startsWith("New text.\n\n---\n"));
  const f = await b.drafts.edit(d.id, { body: `Other.\n---\n${stop}\n` }, CTX);
  assert.ok(f.ok);
  assert.equal(f.draft.body.split("To stop further messages").length, 2);
  assert.ok(f.draft.body.startsWith("Other.\n\n---\n"));
});
