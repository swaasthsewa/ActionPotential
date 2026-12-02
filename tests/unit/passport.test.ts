// The Passport receipt page model and what a receipt link may show of its holder (CR-01 task 34.1; CR1-R41.1 to CR1-R41.5,
// CR1-R42.3, CR1-R42.4, AC-R12.3, AC-R12.4, AC-R37.10, AC-R37.11, OD-B = A, OD-K = A, N-07, page spec D5 "Passport wallet").
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReceiptPage, type ReceiptPageInput } from "../../src/views/public-consent.ts";
import { ERASURE_EXPLAINER, JUST_NOW_MS, RETENTION_LINE, passportView, phoneWords, receiptErrorText, RECEIPT_ERRORS } from "../../src/views/passport.ts";
import { givenOnReceipts, linkReceipts } from "../../src/views/holder.ts";
import { PURPOSE_LABELS } from "../../src/views/approvals.ts";
import { sampleLedger } from "../../src/views/sample-ledger.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { build, CTX, PERSON } from "./consent-fakes.ts";

const EMAIL = "asha@example.com";
const PHONE = "+919999901020";
const opts = { demo: false, purposeLabels: PURPOSE_LABELS };

async function link() {
  const b = build({ at: "2026-12-01T09:00:00.000Z" });
  const mine = await b.recorder.recordSelfQr(
    {
      personId: PERSON,
      noticeVersion: "v1",
      personal: { name: "Asha Rao", email: EMAIL, phone: PHONE },
      ticks: [
        { purpose: "follow_up", channel: "email" },
        { purpose: "event_updates", channel: "whatsapp" },
      ],
      evidenceRef: "event:00000000-0000-4000-8000-0000000000e1;form:f1",
    },
    CTX,
  );
  const input = (over: Partial<ReceiptPageInput> = {}): ReceiptPageInput => ({
    business: { name: "Asha Traders", grievanceContact: "grievance@asha.example.com" },
    first: mine[0],
    mine: b.receipts.get(CTX.workspaceId) ?? [],
    events: b.events.get(CTX.workspaceId) ?? [],
    where: "Pune Expo",
    candidates: { name: "Asha Rao", organisation: null, emails: [EMAIL, "asha.other@example.com"], phones: [PHONE, "+919999901021"] },
    chain: { ok: true, brokenAt: null },
    ...over,
  });
  return { b, mine, input };
}

test("the holder line shows only the values the link's receipts prove, never other values held for the person (N-07)", async () => {
  const { mine, input } = await link();
  const v = buildReceiptPage(input());
  assert.deepEqual(v.holder, { name: "Asha Rao", email: EMAIL, phone: PHONE });
  const p = passportView(v, {}, new Date("2026-12-01T10:00:00.000Z"), opts);
  assert.equal(p.holderLine, "Holder: Asha Rao · asha@example.com · +91 99999 01020");
  assert.equal(JSON.stringify(p).includes("asha.other@example.com"), false);
  assert.equal(JSON.stringify(p).includes("01021"), false);
  // Someone typed the victim's email with their own name on the form: the stored name does not match, so it is not shown.
  const stranger = buildReceiptPage(input({ candidates: { name: "Real Owner Name", organisation: null, emails: ["victim@example.com"], phones: ["+919999901099"] } }));
  assert.deepEqual(stranger.holder, {});
  assert.equal(passportView(stranger, {}, new Date(), opts).holderLine, "Holder: [details kept as salted hashes only]");
  assert.deepEqual(givenOnReceipts(mine, null), {});
  assert.deepEqual(givenOnReceipts(mine.map((r) => ({ ...r, fieldSalts: null })), input().candidates), {}, "no salts, no proof");
  assert.deepEqual(linkReceipts([...mine, { ...mine[0], id: "other", evidenceRef: "event:x;form:other" }], mine[0]).map((r) => r.id), mine.map((r) => r.id));
});

test("each purpose shows its words, an Agreed pill with date and place, how, channel, retention and Withdraw this purpose (CR1-R41.1, CR1-R41.2)", async () => {
  const { mine, input } = await link();
  const p = passportView(buildReceiptPage(input()), {}, new Date("2026-12-01T10:00:00.000Z"), opts);
  assert.equal(p.businessName, "Asha Traders");
  assert.equal(p.keyIdShort, "k1");
  assert.deepEqual(p.purposes.map((x) => x.purpose), ["follow_up", "event_updates"]);
  const f = p.purposes[0];
  assert.equal(f.words, "Follow up with you about the conversation you had with us");
  assert.deepEqual(f.pill, { tone: "leaf", text: "Agreed (1 Dec at 14:30 · Pune Expo)" });
  assert.equal(f.status, "You agreed");
  assert.deepEqual([f.when, f.where, f.how, f.channels], ["1 Dec at 14:30", "Pune Expo", "You ticked the box yourself on the sign-up form", "email"]);
  assert.equal(f.retention, RETENTION_LINE);
  assert.equal(RETENTION_LINE, "Kept while the basis is valid, plus 365 days; deleted 30 days after a withdrawal. The signed record is kept 7 years (proof of compliance).");
  assert.deepEqual(f.withdraw, { which: "follow_up", receiptId: mine[0].id, label: "Withdraw this purpose" });
  assert.equal(p.purposes[1].withdraw?.receiptId, mine[1].id);
  assert.equal(p.canWithdrawAll, true);
  assert.equal(p.grievanceLine, "Grievance contact: grievance@asha.example.com");
  assert.equal(p.erase?.note, "We record your request, and the business must complete it within 30 days.");
  assert.equal(passportView(buildReceiptPage(input()), {}, new Date(), { ...opts, demo: true }).erase?.note, "This is a demo copy, so your details are erased at once and you can see the result here.");
});

test("after a withdrawal the purpose reads Withdrawn just now, the new event is listed, and drafts are shown blocked (CR1-R41.4)", async () => {
  const { b, mine, input } = await link();
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "event_updates", actor: `person:${PERSON}`, receiptId: mine[1].id }, CTX);
  const at = "2026-12-01T09:00:00.000Z";
  const v = buildReceiptPage(input({ events: b.events.get(CTX.workspaceId) ?? [] }));
  const soon = new Date(Date.parse(at) + 60_000);
  const p = passportView(v, { withdrawn: "event_updates", at }, soon, opts);
  const w = p.purposes.find((x) => x.purpose === "event_updates");
  assert.deepEqual([w?.pill, w?.status, w?.withdraw], [{ tone: "coral", text: "Withdrawn just now" }, "You withdrew", null]);
  assert.deepEqual(p.check.events.map((e) => [e.seq, e.isNew]), [[1, false], [2, false], [3, true]]);
  assert.match(p.check.events[2].text, /^Withdrew · Event updates · /);
  const state = JSON.parse(p.check.json);
  assert.deepEqual(state.status, { follow_up: "agreed", event_updates: "withdrawn" });
  assert.deepEqual(state.waitingDrafts, { allowed: ["follow_up"], blocked: ["event_updates"] });
  assert.equal(state.latestSeq, 3);
  // Later, or without the redirect's query, it reads Withdrawn with the time.
  const later = passportView(v, { withdrawn: "event_updates", at }, new Date(Date.parse(at) + JUST_NOW_MS + 60_000), opts);
  assert.equal(later.purposes[1].pill.text, "Withdrawn (1 Dec at 14:30)");
  assert.equal(passportView(v, {}, soon, opts).purposes[1].pill.text, "Withdrawn (1 Dec at 14:30)");
  assert.equal(passportView(v, { withdrawn: "all", at }, soon, opts).purposes[1].pill.text, "Withdrawn just now");
});

test("the live record card states the receipt, person, contact, status, drafts, chain result and latest seq as JSON (CR1-R41.3)", async () => {
  const { mine, input } = await link();
  const p = passportView(buildReceiptPage(input()), {}, new Date(), opts);
  const state = JSON.parse(p.check.json);
  assert.deepEqual(Object.keys(state), ["receipt", "payloadDigest", "person", "contact", "status", "waitingDrafts", "chain", "latestSeq"]);
  assert.equal(state.receipt, mine[0].id.slice(0, 8));
  assert.equal(state.person, "Asha Rao");
  assert.equal(state.contact, "asha@example.com · +91 99999 01020");
  assert.equal(state.chain, "verified");
  assert.equal(state.latestSeq, 2);
  assert.deepEqual(p.check.pill, { tone: "glass", text: "Personal fields held · receipts keep salted hashes" });
  assert.equal(p.check.chainSentence, "Ledger check: every hash link, signature and checkpoint of the business's ledger verifies.");
  const broken = passportView(buildReceiptPage(input({ chain: { ok: false, brokenAt: 7 } })), {}, new Date(), opts);
  assert.equal(JSON.parse(broken.check.json).chain, "break found at seq 7");
  assert.equal(passportView(buildReceiptPage(input({ chain: null })), {}, new Date(), opts).check.chainSentence, "The ledger was not checked for this page.");
});

test("after an erasure the holder reads [erased], the pill says the chain is valid, and nothing personal is left (CR1-R42.3, CR1-P7)", async () => {
  const { b, mine, input } = await link();
  for (const r of mine) await b.ledger.append({ kind: "erased", actor: "owner", receiptId: r.id, payloadDigest: r.payloadDigest }, CTX);
  // erase_person nulls the salts; the candidates now hold the redacted name.
  const erasedReceipts = (b.receipts.get(CTX.workspaceId) ?? []).map((r) => ({ ...r, fieldSalts: null }));
  const v = buildReceiptPage(input({ mine: erasedReceipts, first: erasedReceipts[0], events: b.events.get(CTX.workspaceId) ?? [], candidates: { name: "[erased]", organisation: null, emails: [], phones: [] } }));
  assert.equal(v.erased, true);
  const p = passportView(v, {}, new Date(), opts);
  assert.equal(p.holderLine, "Holder: [erased]");
  assert.deepEqual(p.check.pill, { tone: "leaf", text: "Personal fields erased (chain valid)" });
  const state = JSON.parse(p.check.json);
  assert.deepEqual([state.person, state.contact], ["[erased, salted hash kept]", "[erased]"]);
  assert.deepEqual(state.waitingDrafts, { allowed: [], blocked: ["follow_up", "event_updates"] });
  assert.ok(p.purposes.every((x) => x.pill.text === "Erased" && x.withdraw === null && x.status === "Your details were erased"));
  assert.equal(p.erase, null);
  assert.equal(p.canWithdrawAll, false);
  for (const needle of [EMAIL, PHONE, "Asha Rao", "01020"]) assert.equal(JSON.stringify(p).includes(needle), false, needle);
  assert.deepEqual(passportView(buildReceiptPage(input({ mine: erasedReceipts, first: erasedReceipts[0], events: b.events.get(CTX.workspaceId) ?? [], chain: { ok: false, brokenAt: 2 } })), {}, new Date(), opts).check.pill.tone, "coral");
});

test("the sample passport on /trust comes from the sample ledger, and every sentence is plain copy", async () => {
  const s = await sampleLedger();
  const p = passportView(s.passport, {}, new Date("2026-12-02T00:00:00.000Z"), { demo: false, purposeLabels: s.labels });
  assert.equal(p.holderLine, "Holder: Asha Verma · asha.verma@example.com · +91 99999 01001");
  assert.deepEqual(p.purposes.map((x) => x.pill.tone), ["leaf", "coral"]);
  assert.equal(p.keyIdShort, "sample-k1");
  assert.equal(phoneWords("+14155550100"), "+14155550100");
  assert.equal(receiptErrorText("choice"), "That choice is not on your receipt.");
  assert.equal(receiptErrorText("<script>"), RECEIPT_ERRORS.failed, "an unknown code gets fixed words, never the code");
  assert.equal(receiptErrorText(undefined), null);
  const words = [p.holderLine, p.grievanceLine, p.erase?.note ?? "", p.check.chainSentence, p.check.pill.text, ERASURE_EXPLAINER, RETENTION_LINE, ...Object.values(RECEIPT_ERRORS), ...p.purposes.flatMap((x) => [x.pill.text, x.status])];
  assert.deepEqual(checkText("src/views/passport.ts", words.join("\n")), []);
});
