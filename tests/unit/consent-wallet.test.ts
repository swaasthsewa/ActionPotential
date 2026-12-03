// The Passport wallet on /consent (CR-02 W1-I1): CR2-R15.1. Judge_Tour step 8 lands on #passport-wallet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  consentWalletView,
  NAME_ERASED,
  NAME_NOT_SHOWN,
  OWNER_METHOD_WORDS,
  STATE_PILLS,
  WALLET_EMPTY,
  WALLET_ERROR,
  WALLET_HEADING,
  WALLET_HOW,
  WALLET_LATEST,
  WALLET_SAMPLE_LINK,
  walletPersonIds,
} from "../../src/views/consent-wallet.ts";
import { consentPageView, type ConsentDeps } from "../../src/views/consent.ts";
import { currentStep, JUDGE_TOUR_STEPS } from "../../src/platform/judge-tour.ts";
import { checkText } from "../../scripts/check-copy.ts";
import { build, CTX, STAFF, WS } from "./consent-fakes.ts";

const person = (n: number): string => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;
const NAMES = new Map([
  [person(1), "Asha Rao"],
  [person(2), "Vikram Shah"],
  [person(3), "Meera Iyer"],
]);

/** Asha: follow-up by card, then event updates by the form (withdrawn later). Vikram: follow-up by card. Meera: card, erased. */
async function ledger() {
  const b = build();
  await b.recorder.recordCardGiven({ personId: person(1), channel: "email", noticeVersion: "v1", personal: { email: "asha@example.com" }, capturedBy: STAFF }, CTX);
  await b.recorder.recordSelfQr({ personId: person(1), noticeVersion: "v1", personal: { email: "asha@example.com" }, ticks: [{ purpose: "event_updates", channel: "whatsapp" }] }, CTX);
  await b.recorder.recordCardGiven({ personId: person(2), channel: "whatsapp", noticeVersion: "v1", personal: { phone: "+919999901002" }, capturedBy: STAFF }, CTX);
  const meera = await b.recorder.recordCardGiven({ personId: person(3), channel: "email", noticeVersion: "v1", personal: { email: "meera@example.com" }, capturedBy: STAFF }, CTX);
  await b.recorder.recordWithdrawal({ personId: person(1), purpose: "event_updates", actor: "person" }, CTX);
  await b.ledger.append({ kind: "erased", actor: "owner", receiptId: meera.id, payloadDigest: meera.payloadDigest }, CTX);
  const receipts = b.receipts.get(WS) ?? [];
  const events = b.events.get(WS) ?? [];
  return { b, receipts, events };
}

test("counts receipts by purpose and state, with one sentence of where things stand (CR2-R15.1)", async () => {
  const { receipts, events } = await ledger();
  const v = consentWalletView({ receipts, events, names: NAMES, chain: { ok: true }, keyId: "k1" });
  assert.deepEqual(v.totals, { receipts: 4, people: 3, agreed: 2, withdrawn: 1, erased: 1 });
  assert.equal(v.sentence, "4 receipts for 3 people: 2 with consent valid, 1 withdrawn, 1 erased.");
  assert.deepEqual(
    v.purposes.map((p) => [p.purpose, p.label, p.agreed, p.withdrawn, p.erased]),
    [
      ["follow_up", "Follow-up", 2, 0, 1],
      ["event_updates", "Event updates", 0, 1, 0],
    ],
  );
  assert.equal(v.purposes[0].words, "2 with consent valid, 0 withdrawn, 1 erased");
  assert.deepEqual(v.chain, { tone: "leaf", text: "Chain verified, withdrawals and erasures included" });
  assert.equal(v.keyIdShort, "k1");
});

test("the newest receipts come first, with the member's view of names, the state pill and how the basis was recorded", async () => {
  const { receipts, events } = await ledger();
  const v = consentWalletView({ receipts, events, names: NAMES, chain: { ok: true }, keyId: "k1" });
  assert.deepEqual(
    v.latest.map((r) => [r.person, r.purpose, r.channel, r.pill.text]),
    [
      [NAME_ERASED, "Follow-up", "Email", "Details erased"],
      ["Vikram Shah", "Follow-up", "WhatsApp", "Consent valid"],
      ["Asha Rao", "Event updates", "WhatsApp", "Consent withdrawn"],
      ["Asha Rao", "Follow-up", "Email", "Consent valid"],
    ],
  );
  assert.equal(v.latest[1].href, `/people/${person(2)}`);
  assert.equal(v.latest[0].href, null, "an erased person has no link and no name");
  assert.equal(v.latest[1].how, OWNER_METHOD_WORDS.card_given);
  assert.equal(v.latest[2].how, OWNER_METHOD_WORDS.self_qr);
  assert.match(v.latest[1].when, /^\d{1,2} \w{3} at \d{2}:\d{2}$/);
  assert.equal(v.latest[1].receipt.length, 8);
  assert.equal(v.more, 0);
  assert.equal(v.moreLine, null);
});

test("without member names, no name and no person link is shown", async () => {
  const { receipts, events } = await ledger();
  const v = consentWalletView({ receipts, events, names: null, chain: { ok: true }, keyId: "k1" });
  assert.ok(v.latest.every((r) => (r.person === NAME_NOT_SHOWN || r.person === NAME_ERASED) && r.href === null));
  assert.ok(!JSON.stringify(v).includes("Asha"));
  // A name the people table already reads as erased is never shown as a name.
  const stale = consentWalletView({ receipts, events, names: new Map([[person(2), NAME_ERASED]]), chain: null, keyId: null });
  assert.equal(stale.latest.find((r) => r.channel === "WhatsApp" && r.purpose === "Follow-up")?.href, null);
});

test("lists at most WALLET_LATEST receipts and says where the rest are; asks names only for those people", async () => {
  const b = build();
  for (let i = 0; i < WALLET_LATEST + 2; i++) {
    await b.recorder.recordCardGiven({ personId: person(10 + i), channel: "email", noticeVersion: "v1", personal: { email: `p${i}@example.com` }, capturedBy: STAFF }, CTX);
  }
  const receipts = b.receipts.get(WS) ?? [];
  const v = consentWalletView({ receipts, events: b.events.get(WS) ?? [], names: new Map(), chain: { ok: true }, keyId: "k1" });
  assert.equal(v.latest.length, WALLET_LATEST);
  assert.equal(v.more, 2);
  assert.equal(v.moreLine, "2 older receipts are in the events list below and in the ledger export.");
  const ids = walletPersonIds(receipts);
  assert.equal(ids.length, WALLET_LATEST);
  assert.ok(!ids.includes(person(10)) && !ids.includes(person(11)), "the two oldest are not asked for");
});

test("an empty ledger reads as the empty sentence, with no chain pill; a break names its event", async () => {
  const empty = consentWalletView({ receipts: [], events: [], names: null, chain: null, keyId: "k1" });
  assert.equal(empty.sentence, WALLET_EMPTY);
  assert.deepEqual([empty.purposes, empty.latest, empty.chain], [[], [], null]);
  const { receipts, events } = await ledger();
  assert.deepEqual(consentWalletView({ receipts, events, names: null, chain: { ok: false, seq: 4 }, keyId: null }).chain, { tone: "coral", text: "Chain break found at event 4" });
});

function deps(b: ReturnType<typeof build>, personNames?: ConsentDeps["personNames"]): ConsentDeps {
  return { store: b.store, exporter: b.exporter, keys: b.keys, signingKeyId: async () => "k1", personNames };
}

test("consentPageView carries the wallet for the owner, with names read only for the newest receipts' people", async () => {
  const { b } = await ledger();
  let asked: string[] = [];
  const v = await consentPageView("owner", WS, deps(b, async (ws, ids) => ((asked = ids), assert.equal(ws, WS), NAMES)));
  assert.equal(v.state, "ready");
  assert.equal(v.wallet?.totals.receipts, 4);
  assert.equal(v.wallet?.chain?.tone, "leaf");
  assert.deepEqual(new Set(asked), new Set([person(1), person(2), person(3)]));
  assert.ok(v.wallet?.latest.some((r) => r.person === "Vikram Shah"));
});

test("staff get the owner-only refusal and no name is read; a failed name read shows no names", async () => {
  const { b } = await ledger();
  let read = false;
  const staff = await consentPageView("staff", WS, deps(b, async () => ((read = true), NAMES)));
  assert.equal(staff.state, "owner_only");
  assert.equal(staff.wallet, null);
  assert.equal(read, false);
  const failed = await consentPageView("owner", WS, deps(b, async () => Promise.reject(new Error("down"))));
  assert.equal(failed.state, "ready");
  assert.ok(failed.wallet?.latest.every((r) => r.person === NAME_NOT_SHOWN || r.person === NAME_ERASED));
});

test("an empty workspace still has the wallet, so the tour's anchor lands on it", async () => {
  const v = await consentPageView("owner", WS, deps(build()));
  assert.equal(v.state, "empty");
  assert.equal(v.wallet?.sentence, WALLET_EMPTY);
});

test("Judge_Tour step 8 opens /consent#passport-wallet, and the wallet component carries that id", () => {
  const step = JUDGE_TOUR_STEPS.find((s) => s.n === 8);
  assert.equal(step?.next, "/consent#passport-wallet");
  assert.equal(currentStep({ pathname: "/consent", hash: "#passport-wallet" }, "copy"), 8);
  const tsx = readFileSync(new URL("../../components/trust/passport.tsx", import.meta.url), "utf8");
  const wallet = tsx.slice(tsx.indexOf("export function WorkspaceWallet"));
  assert.match(wallet, /<section id="passport-wallet"/);
  assert.doesNotMatch(wallet, /method="post"/, "the wallet repeats no withdraw or erase action");
  const page = readFileSync(new URL("../../app/consent/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<WorkspaceWallet view=\{view\.wallet \?\? null\} \/>/);
});

test("the wallet copy passes check:copy and uses the honest status words", () => {
  const copy = [WALLET_HEADING, WALLET_HOW, WALLET_SAMPLE_LINK.label, WALLET_EMPTY, WALLET_ERROR, NAME_NOT_SHOWN, ...Object.values(OWNER_METHOD_WORDS), ...Object.values(STATE_PILLS).map((p) => p.text)];
  for (const line of copy) {
    assert.deepEqual(checkText("src/views/consent-wallet.ts", line), [], line);
    assert.ok(!line.includes("!"), line);
  }
  assert.deepEqual([STATE_PILLS.active.text, STATE_PILLS.withdrawn.text], ["Consent valid", "Consent withdrawn"]);
});
