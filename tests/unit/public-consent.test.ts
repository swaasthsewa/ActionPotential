// Tasks 15.2, 15.3: Visitor_Form submit and Receipt_Page withdrawal against the in-memory consent fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  GENERIC_REJECTION,
  INVALID_LINK,
  offersFor,
  receiptPageView,
  submitVisitor,
  visitorFormView,
  withdrawAction,
  withdrawalNotice,
  type EventContext,
  type ReceiptDeps,
  type TokenKind,
  type VisitorDeps,
} from "../../src/views/public-consent.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { STANDARD_NOTICE, type EventRow } from "../../src/views/events.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, WS } from "./consent-fakes.ts";

const POW_KEY = "test-pow-key-for-unit-tests";
const EVENT_ID = "55555555-5555-4555-8555-555555555555";
const EVENT_TOKEN = "event-token-0123456789abc";
const NOW = Date.parse("2026-12-02T08:00:00.000Z");

const event = (kind: EventRow["kind"] = "trade_show"): EventRow => ({
  id: EVENT_ID, name: "Expo 2026", kind, venue: "Hall 3", startsOn: "2026-12-02", endsOn: "2026-12-03",
  noticeText: STANDARD_NOTICE, noticeVersion: "n1-abc", createdAt: "2026-12-01T00:00:00.000Z",
});

function solve(challenge: string): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
  }
}

function setup(kind: EventRow["kind"] = "trade_show") {
  const seeded = [1, 2, 3].map((i) => ({ id: `66666666-6666-4666-8666-${String(i).padStart(12, "0")}`, status: "active" as const, phoneE164: "+919876543210", email: "a@example.com" }));
  const b = buildDrafts({ at: "2026-12-02T08:35:00.000Z", people: seeded });
  const tokens = new Map<string, { workspaceId: string; targetId: string }>();
  const key = (k: TokenKind, h: Buffer) => `${k}:${h.toString("hex")}`;
  tokens.set(key("visitor_form", hashToken(EVENT_TOKEN)), { workspaceId: WS, targetId: EVENT_ID });
  const resolver = { resolve: async (k: TokenKind, h: Buffer) => tokens.get(key(k, h)) ?? null };
  const ec: EventContext = { event: event(kind), business: { name: "Asha Traders", grievanceContact: "help@asha.example", signingKeyId: "k1", ctx: CTX } };
  const loadEvent = async (ws: string, id: string) => (ws === WS && id === EVENT_ID ? ec : null);
  const people = new Map<string, string>();
  let n = 0;
  const visitor: VisitorDeps = {
    resolver,
    loadEvent,
    people: {
      ensure: async (_ws, p) => {
        const k = p.email ?? p.phone ?? p.name;
        if (!people.has(k)) people.set(k, `66666666-6666-4666-8666-${String(++n).padStart(12, "0")}`);
        return people.get(k)!;
      },
    },
    recorderFor: () => b.recorder,
    issueReceiptToken: async (ws, receiptId, hash) => void tokens.set(key("receipt", hash), { workspaceId: ws, targetId: receiptId }),
    tx: b.tx,
    powSecret: POW_KEY,
    nowMs: () => NOW,
  };
  const receipt: ReceiptDeps = {
    resolver,
    consent: b.store,
    receiptById: async (ws, id) => (await b.store.allReceipts(ws)).find((r) => r.id === id) ?? null,
    business: async () => ec.business,
    loadEvent,
    withdrawal: b.withdrawal,
  };
  return { b, visitor, receipt, people, tokens };
}

const filled = (over: Record<string, unknown> = {}) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Asha Rao", email: "Asha@Example.com", phone: "98765 43210", organisation: "Rao Traders", website: "", powChallenge: challenge, powNonce: solve(challenge), ticked: ["follow_up"], ...over };
};

test("the form shows every box unticked by default and the notice, business and grievance contact (AC-R36.2)", async () => {
  const { visitor } = setup();
  const v = await visitorFormView(visitor, EVENT_TOKEN);
  assert.equal(v.state, "ready");
  assert.equal(v.businessName, "Asha Traders");
  assert.equal(v.noticeText, STANDARD_NOTICE);
  assert.equal(v.grievanceContact, "help@asha.example");
  assert.deepEqual(v.offers.map((o) => o.id), ["follow_up", "event_updates", "marketing_email", "marketing_whatsapp"]);
  assert.ok(v.challenge.length > 0);
});

test("admissions updates are offered for school or college events only", () => {
  assert.ok(!offersFor("trade_show").some((o) => o.id === "admissions_updates"));
  assert.ok(offersFor("institutional").some((o) => o.id === "admissions_updates"));
});

test("an unknown, short or wrong-kind token gives the invalid view and stores nothing", async () => {
  const { visitor } = setup();
  assert.equal((await visitorFormView(visitor, "nope")).state, "invalid");
  assert.equal((await visitorFormView(visitor, "x".repeat(30))).state, "invalid");
  const r = await submitVisitor(visitor, "x".repeat(30), filled());
  assert.deepEqual(r, { ok: false, error: INVALID_LINK, code: "invalid", status: 404 });
});

test("a submit with ticked purposes creates the person and one receipt per ticked purpose and contact, and returns a receipt token (AC-R12.5, AC-R36.1)", async () => {
  const { b, visitor, people } = setup();
  const r = await submitVisitor(visitor, EVENT_TOKEN, filled({ ticked: ["follow_up", "marketing_email"] }));
  assert.ok(r.ok && r.kind === "receipt");
  if (!r.ok || r.kind !== "receipt") return;
  assert.equal(people.size, 1);
  const receipts = await b.store.allReceipts(WS);
  // follow_up on email and whatsapp (both contacts given) plus marketing_email on email.
  assert.deepEqual(receipts.map((x) => `${x.purpose}/${x.channel}`).sort(), ["follow_up/email", "follow_up/whatsapp", "marketing_email/email"]);
  assert.equal(r.receiptCount, 3);
  for (const x of receipts) {
    assert.equal(x.method, "self_qr");
    assert.equal(x.basis, "consent");
    assert.match(x.evidenceRef ?? "", /^event:5{8}-5{4}-4555-8555-5{12};form:/);
    assert.ok(!JSON.stringify(x).includes("Asha Rao"), "names are held only as salted hashes");
  }
  const view = await receiptPageView(setup().receipt, r.receiptToken);
  assert.equal(view.state, "invalid", "a token from another setup does not resolve");
});

test("unticked purposes get no receipt, and ticking nothing is refused", async () => {
  const { b, visitor, people } = setup();
  const r = await submitVisitor(visitor, EVENT_TOKEN, filled({ ticked: [] }));
  assert.equal(r.ok, false);
  assert.equal(people.size, 0);
  assert.equal((await b.store.allReceipts(WS)).length, 0);
});

test("a filled honeypot, a missing proof and a forged proof create no person and no receipt", async () => {
  const { b, visitor, people } = setup();
  const bad = [
    filled({ website: "http://spam.example" }),
    filled({ powNonce: "" }),
    filled({ powChallenge: "1.2.3" }),
    filled({ powNonce: "0" }),
    filled({ powChallenge: issueChallenge("another-secret", NOW), powNonce: "1" }),
  ];
  for (const input of bad) {
    const r = await submitVisitor(visitor, EVENT_TOKEN, input);
    assert.equal(r.ok, false);
  }
  const honey = await submitVisitor(visitor, EVENT_TOKEN, filled({ website: "x" }));
  assert.deepEqual(honey, { ok: false, error: GENERIC_REJECTION, code: "rejected", status: 400 });
  assert.equal(people.size, 0);
  assert.equal((await b.store.allReceipts(WS)).length, 0);
});

test("validation: name, a contact, phone and email shape, and a fixed channel needs its contact", async () => {
  const { b, visitor, people } = setup();
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ name: " " }, /name/],
    [{ email: "", phone: "" }, /phone number or an email/],
    [{ phone: "12" }, /phone number/],
    [{ email: "not-an-email" }, /valid email/],
    [{ email: "", ticked: ["marketing_email"] }, /email address/],
    [{ phone: "", ticked: ["marketing_whatsapp"] }, /phone number/],
    [{ ticked: ["admissions_updates"] }, new RegExp(GENERIC_REJECTION)],
    [{ ticked: ["nonsense"] }, new RegExp(GENERIC_REJECTION)],
  ];
  for (const [over, re] of cases) {
    const r = await submitVisitor(visitor, EVENT_TOKEN, filled(over));
    assert.ok(!r.ok, JSON.stringify(over));
    if (!r.ok) assert.match(r.error, re);
  }
  assert.equal(people.size, 0);
  assert.equal((await b.store.allReceipts(WS)).length, 0);
});

test("a failure part-way through stores no receipt (one transaction)", async () => {
  const { b, visitor } = setup();
  visitor.issueReceiptToken = async () => {
    throw new Error("token insert failed");
  };
  await assert.rejects(submitVisitor(visitor, EVENT_TOKEN, filled()), /token insert failed/);
  assert.equal((await b.store.allReceipts(WS)).length, 0);
  assert.equal((await b.store.allEvents(WS)).length, 0);
});

async function submitted(ticked: string[], over: Record<string, unknown> = {}) {
  const s = setup();
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ ticked, ...over }));
  assert.ok(r.ok && r.kind === "receipt");
  if (!r.ok || r.kind !== "receipt") throw new Error("submit failed");
  return { ...s, token: r.receiptToken };
}

test("the receipt page shows the business, each purpose in words with when, where, how and channel, retention, rights and the grievance contact (AC-R37.11)", async () => {
  const { receipt, token } = await submitted(["follow_up", "event_updates"], { phone: "" });
  const v = await receiptPageView(receipt, token);
  assert.equal(v.state, "ready");
  assert.equal(v.businessName, "Asha Traders");
  assert.deepEqual(v.items.map((i) => i.purpose).sort(), ["event_updates", "follow_up"]);
  const f = v.items.find((i) => i.purpose === "follow_up")!;
  assert.equal(f.words, "Follow up with you about the conversation you had with us");
  assert.equal(f.channels, "email");
  assert.equal(f.where, "Expo 2026, Hall 3");
  assert.equal(f.how, "You ticked the box yourself on the sign-up form");
  assert.match(f.when, /^\d{1,2} Dec at \d\d:\d\d$/);
  assert.equal(f.withdrawLabel, "Withdraw this purpose");
  assert.equal(v.grievanceContact, "help@asha.example");
  assert.ok(v.rights.length === 4 && v.retention.length > 0);
  assert.equal(v.canWithdrawAll, true);
  assert.equal(v.withdrawAllLabel, "Withdraw everything");
  assert.equal(v.legal, "Not legal advice.");
});

test("the receipt page shows nothing of another submission or person (AC-R37.10)", async () => {
  const s = setup();
  const a = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ ticked: ["follow_up"], email: "a@example.com", phone: "" }));
  const c1 = issueChallenge(POW_KEY, NOW + 1);
  const bb = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ ticked: ["event_updates"], email: "b@example.com", phone: "", powChallenge: c1, powNonce: solve(c1) }));
  assert.ok(a.ok && bb.ok && a.kind === "receipt" && bb.kind === "receipt");
  if (!a.ok || !bb.ok || a.kind !== "receipt" || bb.kind !== "receipt") return;
  const va = await receiptPageView(s.receipt, a.receiptToken);
  assert.deepEqual(va.items.map((i) => i.purpose), ["follow_up"]);
  const vb = await receiptPageView(s.receipt, bb.receiptToken);
  assert.deepEqual(vb.items.map((i) => i.purpose), ["event_updates"]);
  assert.equal((await receiptPageView(s.receipt, "y".repeat(30))).state, "invalid");
  assert.equal((await receiptPageView(s.receipt, EVENT_TOKEN)).state, "invalid", "an event token is not a receipt token");
});

test("withdrawing one purpose records it at once, blocks that purpose's drafts, leaves the other, and the page confirms (AC-R12.4a to AC-R12.4c)", async () => {
  const { b, receipt, token, people } = await submitted(["follow_up", "event_updates"], { phone: "" });
  const personId = [...people.values()][0];
  const waiting = await b.drafts.create({ personId, purpose: "follow_up", channel: "email", body: "Hello" }, CTX);
  const other = await b.drafts.create({ personId, purpose: "event_updates", channel: "email", body: "Hello" }, CTX);
  assert.equal(waiting.status, "waiting");
  const r = await withdrawAction(receipt, token, "follow_up");
  assert.ok(r.ok);
  assert.match(r.location, new RegExp(`^/c/r/${token}\\?withdrawn=follow_up&at=`));
  const q = new URL(r.location, "https://x.test").searchParams;
  const notice = withdrawalNotice(q.get("withdrawn") ?? undefined, q.get("at") ?? undefined);
  assert.match(notice?.text ?? "", /^Done\. On \d/);
  const v = await receiptPageView(receipt, token);
  assert.equal(v.items.find((i) => i.purpose === "follow_up")!.state, "withdrawn");
  assert.equal(v.items.find((i) => i.purpose === "follow_up")!.withdrawLabel, null);
  assert.equal(v.items.find((i) => i.purpose === "event_updates")!.state, "active");
  assert.equal((await b.gate.allow({ personId, purpose: "follow_up", channel: "email" }, CTX)).allowed, false);
  assert.equal((await b.gate.allow({ personId, purpose: "event_updates", channel: "email" }, CTX)).allowed, true);
  assert.equal((await b.draftStore.get(WS, waiting.id))!.status, "blocked");
  assert.match((await b.draftStore.get(WS, waiting.id))!.blockedReason ?? "", /^Withdrawn on 2 Dec at 14:05 through their receipt link$/);
  assert.equal((await b.draftStore.get(WS, other.id))!.status, "waiting");
});

test("withdraw everything withdraws every purpose and the person; a purpose not on the receipt is refused", async () => {
  const { b, receipt, token, people } = await submitted(["follow_up", "event_updates"], { phone: "" });
  const personId = [...people.values()][0];
  const refused = await withdrawAction(receipt, token, "marketing_email");
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 400);
  assert.equal((await withdrawAction(receipt, token, "")).ok, false);
  assert.equal((await withdrawAction(receipt, "z".repeat(30), "all")).status, 404);
  const r = await withdrawAction(receipt, token, "all");
  assert.ok(r.ok);
  const v = await receiptPageView(receipt, token);
  assert.ok(v.items.every((i) => i.state === "withdrawn"));
  assert.equal(v.canWithdrawAll, false);
  for (const purpose of ["follow_up", "event_updates"] as const) assert.equal((await b.gate.allow({ personId, purpose, channel: "email" }, CTX)).allowed, false);
  assert.match(withdrawalNotice("all", new Date().toISOString())?.text ?? "", /^Done\. You withdrew everything/);
});

test("withdrawalNotice ignores unknown purposes and bad times", () => {
  assert.equal(withdrawalNotice(undefined, undefined), null);
  assert.equal(withdrawalNotice("bogus", new Date().toISOString()), null);
  assert.equal(withdrawalNotice("all", "not-a-date"), null);
  assert.equal(withdrawalNotice("<script>", new Date().toISOString()), null);
});

test("withdrawing an already withdrawn purpose records nothing more but still confirms", async () => {
  const { b, receipt, token, people } = await submitted(["follow_up", "event_updates"], { phone: "" });
  const personId = [...people.values()][0];
  const count = async (): Promise<number> => {
    const rs = await b.store.receiptsForPerson(WS, personId);
    return (await b.store.eventsForReceipts(WS, rs.map((r) => r.id))).filter((e) => e.kind === "withdrawn").length;
  };
  assert.ok((await withdrawAction(receipt, token, "follow_up")).ok);
  const once = await count();
  const again = await withdrawAction(receipt, token, "follow_up");
  assert.ok(again.ok);
  assert.match(again.location, /withdrawn=follow_up&at=/);
  assert.equal(await count(), once);
  assert.ok((await withdrawAction(receipt, token, "all")).ok);
  const all = await count();
  assert.ok((await withdrawAction(receipt, token, "all")).ok);
  assert.equal(await count(), all);
});

test("rejected submits carry a short code that maps to fixed words; unknown codes show nothing", async () => {
  const { formErrorText, FORM_ERRORS } = await import("../../src/views/public-consent.ts");
  assert.equal(formErrorText("pow"), FORM_ERRORS.pow);
  assert.equal(formErrorText("Call +91 99999 now"), null);
  assert.equal(formErrorText("__proto__"), null);
  assert.equal(formErrorText(undefined), null);
});
