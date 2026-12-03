// CR-01 task 44.1 (original tasks 42.1 and 42.2) and 44.2: the college fair age question, the guardian page, the expiry and the
// staff side. CR1-R46.1, CR1-R46.2, AC-R2.3, AC-R2.4b, AC-R12.9, AC-R38.1 to AC-R38.5, AC-R38.9. Pure views over in-memory fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  AGE_QUESTION,
  GENERIC_REJECTION,
  offersFor,
  submitVisitor,
  visitorFormView,
  type EventContext,
  type TokenKind,
  type VisitorDeps,
} from "../../src/views/public-consent.ts";
import {
  confirmGuardian,
  createGuardianAction,
  GUARDIAN_FORM_ERRORS,
  guardianFormErrorText,
  guardianPageView,
  guardianSectionView,
  type GuardianPageDeps,
  type GuardianPerson,
} from "../../src/views/guardian.ts";
import {
  channelOf,
  effectiveStatus,
  expiryOf,
  GUARDIAN_CREATE_ERRORS,
  GuardianRequestError,
  guardianToken,
  guardianUrl,
  isGuardianLink,
  maskContact,
  parseGuardianContact,
  type GuardianContact,
  type GuardianRequest,
  type GuardianStore,
} from "../../src/modules/guardian/index.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { issueChallenge, leadingZeroBits, POW_BITS } from "../../src/platform/security/pow.ts";
import { COLLEGE_FAIR_TEMPLATE, STANDARD_NOTICE, type EventRow } from "../../src/views/events.ts";
import { createEdgeGuard, needsSession, publicRouteToken } from "../../src/platform/security/edge-guard.ts";
import { dealBadge, dealCard, minorListView, pipelineBoardView, type BoardDealInput } from "../../src/views/pipeline-board.ts";
import { MINOR_GUARDIAN_REASON, MINOR_REASON, protectedReason } from "../../src/views/deal-autopsy.ts";
import { parseDemoNext, resolveDemoNext } from "../../src/views/demo-next.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, PERSON, WS } from "./consent-fakes.ts";

const POW_KEY = "test-pow-key-for-unit-tests";
const MASTER = "test-master-key-not-a-secret";
const EVENT_ID = "55555555-5555-4555-8555-555555555555";
const EVENT_TOKEN = "event-token-0123456789abc";
const REQUEST_ID = "88888888-8888-4888-8888-888888888888";
const NOW = Date.parse("2026-12-02T08:00:00.000Z");
const AT = "2026-12-02T08:00:00.000Z";
const DAY = 86_400_000;

function solve(challenge: string): string {
  for (let i = 0; ; i++) {
    if (leadingZeroBits(createHash("sha256").update(`${challenge}:${i}`).digest()) >= POW_BITS) return String(i);
  }
}

const fairEvent = (kind: EventRow["kind"] = "college_fair"): EventRow => ({
  id: EVENT_ID, name: "BrightFuture College Fair", kind, venue: "BrightFuture College, Pune", startsOn: "2026-12-02", endsOn: "2026-12-02",
  noticeText: `${STANDARD_NOTICE} ${COLLEGE_FAIR_TEMPLATE.noticeAddition}`, noticeVersion: "n1-fair", createdAt: "2026-12-01T00:00:00.000Z",
});

/** An in-memory GuardianStore with the Postgres store's rules (one pending request, expiry on the Clock, confirm once). */
function memoryGuardians(at: () => Date) {
  const rows = new Map<string, GuardianRequest>();
  const people = new Map<string, GuardianPerson>();
  const tokens = new Map<string, { workspaceId: string; targetId: string }>();
  const audits: string[] = [];
  /** CR2-R25.1: the sealed hand-over contact each confirmation stored, by request id. */
  const handovers = new Map<string, string>();
  let n = 0;
  const issue = (r: GuardianRequest): string => {
    const t = guardianToken(MASTER, r.workspaceId, r.id);
    tokens.set(t.hash.toString("hex"), { workspaceId: r.workspaceId, targetId: r.id });
    return t.token;
  };
  const insert = (ws: string, personId: string, eventId: string | null, contact: GuardianContact): { request: GuardianRequest; token: string } => {
    const created = at();
    const id = n === 0 ? REQUEST_ID : `88888888-8888-4888-8888-${String(n).padStart(12, "0")}`;
    n += 1;
    const r: GuardianRequest = { id, workspaceId: ws, personId, eventId, createdAt: created.toISOString(), expiresAt: expiryOf(created).toISOString(), status: "pending", confirmedAt: null, receiptId: null, contact, guardian: null, handoverChannel: null };
    rows.set(id, r);
    audits.push("guardian_request.create");
    return { request: { ...r }, token: issue(r) };
  };
  const store: GuardianStore = {
    async createMinor(ws, input) {
      const personId = PERSON;
      people.set(personId, { name: input.name, status: "active", minor: true });
      audits.push("person.create_from_visitor_form");
      return { personId, ...insert(ws, personId, input.eventId, input.contact) };
    },
    async create(ws, input) {
      const p = people.get(input.personId);
      if (!p || !p.minor) throw new GuardianRequestError("not_minor");
      if (p.status !== "active") throw new GuardianRequestError("not_active");
      for (const r of rows.values()) {
        if (r.personId !== input.personId || r.status !== "pending") continue;
        if (effectiveStatus(r, at()) === "pending") throw new GuardianRequestError("pending");
        r.status = "expired";
      }
      return insert(ws, input.personId, input.eventId, input.contact);
    },
    get: async (_ws, id) => (rows.has(id) ? { ...rows.get(id)! } : null),
    latestFor: async (_ws, personId) => [...rows.values()].filter((r) => r.personId === personId).at(-1) ?? null,
    async statusFor(_ws, ids) {
      const out = new Map();
      for (const id of ids) {
        const r = [...rows.values()].filter((x) => x.personId === id).at(-1);
        if (r) out.set(id, effectiveStatus(r, at()));
      }
      return out;
    },
    async markExpired(_ws, id) {
      const r = rows.get(id);
      if (!r || r.status !== "pending" || at().getTime() < Date.parse(r.expiresAt)) return false;
      r.status = "expired";
      audits.push("guardian_request.expire");
      return true;
    },
    async markConfirmed(_ws, id, c) {
      const r = rows.get(id);
      if (!r || r.status !== "pending" || at().getTime() >= Date.parse(r.expiresAt)) return false;
      Object.assign(r, { status: "confirmed", confirmedAt: at().toISOString(), receiptId: c.receiptId, guardian: { name: c.guardianName, relation: c.relation }, handoverChannel: c.handover.channel });
      handovers.set(id, c.handover.valueEnc);
      audits.push("guardian_request.confirm");
      return true;
    },
  };
  return { store, rows, people, tokens, audits, handovers };
}

function setup(kind: EventRow["kind"] = "college_fair") {
  let clock = NOW;
  const b = buildDrafts({ at: AT });
  const g = memoryGuardians(() => new Date(clock));
  const visitorTokens = new Map<string, { workspaceId: string; targetId: string }>();
  const key = (k: TokenKind, h: Buffer) => `${k}:${h.toString("hex")}`;
  visitorTokens.set(key("visitor_form", hashToken(EVENT_TOKEN)), { workspaceId: WS, targetId: EVENT_ID });
  const resolver = {
    resolve: async (k: TokenKind, h: Buffer) => (k === "guardian" ? (g.tokens.get(h.toString("hex")) ?? null) : (visitorTokens.get(key(k, h)) ?? null)),
  };
  const business = { name: "BrightFuture Admissions", grievanceContact: "grievance@brightfuture.example.com", signingKeyId: "k1", ctx: CTX };
  const ec: EventContext = { event: fairEvent(kind), business };
  const loadEvent = async (ws: string, id: string) => (ws === WS && id === EVENT_ID ? ec : null);
  const visitor: VisitorDeps = {
    resolver,
    loadEvent,
    people: { ensure: async () => "99999999-9999-4999-8999-999999999999" },
    recorderFor: () => b.recorder,
    issueReceiptToken: async (ws, receiptId, hash) => void visitorTokens.set(key("receipt", hash), { workspaceId: ws, targetId: receiptId }),
    tx: b.tx,
    powSecret: POW_KEY,
    nowMs: () => NOW,
    guardian: g.store,
  };
  const issued: string[] = [];
  const page: GuardianPageDeps = {
    resolver,
    store: g.store,
    business: async () => business,
    loadEvent,
    person: async (_ws, id) => g.people.get(id) ?? null,
    recorderFor: () => b.recorder,
    receipt: async (ws, id) => (await b.store.allReceipts(ws)).find((r) => r.id === id) ?? null,
    issueReceiptToken: async (_ws, receiptId) => void issued.push(receiptId),
    tx: b.tx,
    baseUrl: "https://app.example",
    masterKey: MASTER,
    system: () => new Date(clock),
  };
  // The guardian page, the guardian store and the ledger fakes all read `clock`.
  return { b, g, visitor, page, issued, setClock: (ms: number) => (clock = ms) };
}

const filled = (over: Record<string, unknown> = {}) => {
  const challenge = issueChallenge(POW_KEY, NOW);
  return { name: "Aarav Patel", website: "", powChallenge: challenge, powNonce: solve(challenge), ...over };
};

async function minorRequest(s: ReturnType<typeof setup>) {
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ age: "minor", guardianContact: "Kavita.Patel@patel-family.example.com" }));
  assert.ok(r.ok && r.kind === "guardian");
  if (!r.ok || r.kind !== "guardian") throw new Error("no guardian request");
  return r.guardianToken;
}

// ---- 42.1: the age question on the Visitor_Form ----

test("a college fair form asks 'Are you 18 or older?' first, with no purpose before the answer (AC-R38.1, AC-R2.3)", async () => {
  const { visitor } = setup();
  const ask = await visitorFormView(visitor, EVENT_TOKEN);
  assert.deepEqual([ask.state, ask.age, ask.offers], ["ready", "ask", []]);
  assert.equal(AGE_QUESTION, "Are you 18 or older?");
  assert.match(ask.noticeText, /If you are under 18/);
  const adult = await visitorFormView(visitor, EVENT_TOKEN, { age: "adult" });
  assert.equal(adult.age, "adult");
  // The college fair template's purposes (AC-R2.4b): no marketing boxes at a college fair.
  assert.deepEqual(adult.offers.map((o) => o.id), ["follow_up", "admissions_updates"]);
  const minor = await visitorFormView(visitor, EVENT_TOKEN, { age: "minor" });
  assert.deepEqual([minor.age, minor.offers], ["minor", []]);
  assert.match(minor.message, /only your name and the phone number or email address of your parent or guardian/);
  assert.equal((await visitorFormView(visitor, EVENT_TOKEN, { age: "maybe" })).age, "ask");
  // Every other kind never asks.
  assert.equal((await visitorFormView(setup("institutional").visitor, EVENT_TOKEN, { age: "minor" })).age, "none");
  assert.deepEqual(offersFor("college_fair").map((o) => o.purpose), [...COLLEGE_FAIR_TEMPLATE.purposes]);
});

test("the age answer is required at a college fair and refused anywhere else", async () => {
  const s = setup();
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ email: "a@example.com", ticked: ["follow_up"] }));
  assert.deepEqual(r.ok ? null : [r.code, r.status], ["age", 400]);
  assert.equal(await s.b.store.allReceipts(WS).then((x) => x.length), 0);
  const other = setup("trade_show");
  const t = await submitVisitor(other.visitor, EVENT_TOKEN, filled({ email: "a@example.com", ticked: ["follow_up"], age: "minor" }));
  assert.deepEqual(t.ok ? null : [t.code, t.error], ["rejected", GENERIC_REJECTION]);
});

test("an adult at a college fair gets the usual receipts, for the template's purposes only", async () => {
  const s = setup();
  const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ age: "adult", email: "asha@example.com", ticked: ["follow_up", "admissions_updates"] }));
  assert.ok(r.ok && r.kind === "receipt" && r.receiptCount === 2);
  const refused = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ age: "adult", email: "asha@example.com", ticked: ["marketing_email"] }));
  assert.deepEqual(refused.ok ? null : refused.code, "rejected");
  assert.equal(s.g.rows.size, 0, "no guardian request for an adult");
});

test("a 'no' records only the name and the guardian's contact: a minor, a pending request, no receipt (AC-R38.2, AC-R38.3)", async () => {
  const s = setup();
  const token = await minorRequest(s);
  assert.equal((await s.b.store.allReceipts(WS)).length, 0, "no purpose at all for the student");
  const [req] = [...s.g.rows.values()];
  assert.deepEqual([req?.status, req?.eventId, req?.contact], ["pending", EVENT_ID, { kind: "email", value: "kavita.patel@patel-family.example.com" }]);
  assert.equal(Date.parse(req?.expiresAt ?? "") - Date.parse(req?.createdAt ?? ""), 14 * DAY);
  assert.deepEqual(s.g.people.get(PERSON), { name: "Aarav Patel", status: "active", minor: true });
  assert.deepEqual(s.g.audits, ["person.create_from_visitor_form", "guardian_request.create"]);
  assert.equal(token, guardianToken(MASTER, WS, REQUEST_ID).token);
});

test("a 'no' with anything beyond the guardian's contact, or without a valid one, stores nothing", async () => {
  for (const [over, code] of [
    [{ phone: "+91 99999 01051" }, "rejected"],
    [{ email: "aarav@example.com" }, "rejected"],
    [{ organisation: "Class 12" }, "rejected"],
    [{ ticked: ["follow_up"] }, "rejected"],
    [{ guardianContact: "" }, "guardian"],
    [{ guardianContact: "call my mum" }, "guardian"],
    [{ name: "" }, "name"],
  ] as const) {
    const s = setup();
    const r = await submitVisitor(s.visitor, EVENT_TOKEN, filled({ age: "minor", guardianContact: "+91 99999 01055", ...over }));
    assert.deepEqual(r.ok ? null : r.code, code, JSON.stringify(over));
    assert.equal(s.g.rows.size + s.g.people.size, 0);
  }
  const s = setup();
  const noStore = await submitVisitor({ ...s.visitor, guardian: undefined }, EVENT_TOKEN, filled({ age: "minor", guardianContact: "+91 99999 01055" }));
  assert.deepEqual(noStore.ok ? null : noStore.code, "unavailable");
});

// ---- 42.2: the guardian page ----

test("the student's view shows the link to forward, and the guardian's view explains what is asked (AC-R38.3, AC-R12.9)", async () => {
  const s = setup();
  const token = await minorRequest(s);
  const student = await guardianPageView(s.page, token, { new: "1" });
  assert.deepEqual([student.state, student.forStudent], ["pending", true]);
  assert.equal(student.link, guardianUrl("https://app.example", token));
  assert.ok(isGuardianLink(student.link ?? ""));
  // CR2-R13.2 (W1-F2): the student's view shares the same link on WhatsApp (no number in the URL) and as a QR.
  assert.ok(student.share?.text.endsWith(student.link ?? "-"));
  assert.match(student.share?.whatsappUrl ?? "", /^https:\/\/wa\.me\/\?text=/);
  assert.ok(student.share?.qr);
  const guardian = await guardianPageView(s.page, token);
  assert.deepEqual([guardian.state, guardian.forStudent, guardian.link, guardian.share], ["pending", false, null, null]);
  assert.equal(guardian.studentName, "Aarav Patel");
  assert.equal(guardian.metAt, "BrightFuture College Fair, BrightFuture College, Pune");
  assert.ok(guardian.asks.some((t) => /follow up about admissions for Aarav Patel/.test(t)));
  assert.ok(guardian.never.some((t) => /No news, offers or other marketing/.test(t)));
  assert.equal(guardian.contactLine, "On email, at k•••@patel-family.example.com.");
  assert.deepEqual(guardian.relations.map((r) => r.value), ["parent", "legal_guardian", "other_family"]);
  assert.match(guardian.validUntil ?? "", /^Valid until /);
  assert.equal((await guardianPageView(s.page, "not-a-real-guardian-token")).state, "invalid");
});

test("the guardian confirms with name and relation: a guardian_link receipt, the request confirmed, a receipt link (AC-R38.4)", async () => {
  const s = setup();
  const token = await minorRequest(s);
  const r = await confirmGuardian(s.page, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes", website: "" });
  assert.match(r.location, new RegExp(`^/c/g/${token}\\?receipt=[A-Za-z0-9_-]{22}$`));
  const receipts = await s.b.store.allReceipts(WS);
  assert.deepEqual(receipts.map((x) => [x.method, x.purpose, x.channel, x.personId]), [["guardian_link", "follow_up", "email", PERSON]]);
  assert.deepEqual(s.issued, [receipts[0]!.id]);
  const req = s.g.rows.get(REQUEST_ID)!;
  assert.deepEqual([req.status, req.receiptId, req.guardian], ["confirmed", receipts[0]!.id, { name: "Kavita Patel", relation: "parent" }]);
  // The Consent_Gate now allows an admissions follow-up to the minor, and nothing else (AC-R38.5).
  s.b.minors.add(PERSON);
  assert.equal((await s.b.gate.allow({ personId: PERSON, purpose: "follow_up", channel: "email" }, CTX)).allowed, true);
  assert.equal((await s.b.gate.allow({ personId: PERSON, purpose: "admissions_updates", channel: "email" }, CTX)).allowed, false);
  // The receipt-style confirmation, with the receipt link only on the redirect.
  const receiptToken = new URL(`https://x${r.location}`).searchParams.get("receipt") ?? "";
  const done = await guardianPageView(s.page, token, { receipt: receiptToken });
  assert.equal(done.state, "confirmed");
  assert.deepEqual([done.receipt?.by, done.receipt?.channel, done.receipt?.receiptId, done.receipt?.receiptLink], ["Kavita Patel, parent", "email", receipts[0]!.id, `/c/r/${receiptToken}`]);
  assert.match(done.receipt?.what ?? "", /follow up about admissions for Aarav Patel, and nothing else/);
  assert.equal((await guardianPageView(s.page, token)).receipt?.receiptLink, null);
  // A second confirmation records nothing more.
  assert.equal((await confirmGuardian(s.page, token, { guardianName: "Someone Else", relation: "parent", agree: "yes" })).location, `/c/g/${token}`);
  assert.equal((await s.b.store.allReceipts(WS)).length, 1);
});

test("the guardian's form is checked, and a refused answer records nothing", async () => {
  const s = setup();
  const token = await minorRequest(s);
  for (const [input, code] of [
    [{ guardianName: "", relation: "parent", agree: "yes" }, "name"],
    [{ guardianName: "K".repeat(201), relation: "parent", agree: "yes" }, "name"],
    [{ guardianName: "Kavita Patel", relation: "aunt", agree: "yes" }, "relation"],
    [{ guardianName: "Kavita Patel", relation: "parent" }, "agree"],
    [{ guardianName: "Kavita Patel", relation: "parent", agree: "yes", website: "x" }, "rejected"],
  ] as const) {
    assert.equal((await confirmGuardian(s.page, token, input)).location, `/c/g/${token}?error=${code}`);
    assert.equal(guardianFormErrorText(code), GUARDIAN_FORM_ERRORS[code]);
  }
  assert.equal((await s.b.store.allReceipts(WS)).length, 0);
  assert.equal(s.g.rows.get(REQUEST_ID)?.status, "pending");
  assert.equal(guardianFormErrorText("<script>"), null);
});

test("a confirmation that loses the race keeps no receipt", async () => {
  const s = setup();
  const token = await minorRequest(s);
  const racing: GuardianPageDeps = { ...s.page, store: { ...s.page.store, markConfirmed: async () => false } };
  assert.equal((await confirmGuardian(racing, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes" })).location, `/c/g/${token}`);
  assert.equal((await s.b.store.allReceipts(WS)).length, 0, "the receipt is rolled back with the transaction");
  assert.deepEqual(s.issued, []);
});

test("an expired link is refused with the reason and the request is marked expired (AC-R38.9)", async () => {
  const s = setup();
  const token = await minorRequest(s);
  // The page and the form read the workspace Clock; 14 days later the link has expired.
  s.setClock(NOW + 14 * DAY);
  const view = await guardianPageView(s.page, token);
  assert.equal(view.state, "expired");
  assert.match(view.message, /valid for 14 days and expired on .+ Nothing was recorded from it\. Ask BrightFuture Admissions for a new link\./);
  assert.equal(s.g.rows.get(REQUEST_ID)?.status, "expired");
  assert.deepEqual(s.g.audits.slice(-1), ["guardian_request.expire"]);
  assert.equal((await confirmGuardian(s.page, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes" })).location, `/c/g/${token}`);
  assert.equal((await s.b.store.allReceipts(WS)).length, 0);
});

test("a request for a person who was erased or withdrew is closed", async () => {
  const s = setup();
  const token = await minorRequest(s);
  s.g.people.set(PERSON, { name: "[erased]", status: "erased", minor: true });
  assert.equal((await guardianPageView(s.page, token)).state, "closed");
  assert.equal((await confirmGuardian(s.page, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes" })).location, `/c/g/${token}`);
  assert.equal((await s.b.store.allReceipts(WS)).length, 0);
});

test("the rules of a request: contact parsing, masking, the 14-day expiry, the derived token and the link check", () => {
  assert.deepEqual(parseGuardianContact(" Kavita.Patel@Patel-Family.example.com "), { kind: "email", value: "kavita.patel@patel-family.example.com" });
  assert.deepEqual(parseGuardianContact("+91 99999 01055"), { kind: "phone", value: "+919999901055" });
  for (const bad of ["", "mum", "a@b", "x".repeat(255), 42, null]) assert.equal(parseGuardianContact(bad), null, String(bad));
  assert.equal(maskContact({ kind: "phone", value: "+919999901055" }), "+91 ••••• ••055");
  assert.equal(channelOf({ kind: "phone" }), "whatsapp");
  const r = { status: "pending" as const, expiresAt: expiryOf(new Date(NOW)).toISOString() };
  assert.equal(effectiveStatus(r, new Date(NOW + 14 * DAY - 1)), "pending");
  assert.equal(effectiveStatus(r, new Date(NOW + 14 * DAY)), "expired");
  assert.equal(effectiveStatus({ status: "confirmed", expiresAt: r.expiresAt }, new Date(NOW + 30 * DAY)), "confirmed");
  assert.equal(effectiveStatus({ status: "pending", expiresAt: "not a time" }, new Date(NOW)), "expired", "an unreadable expiry fails closed");
  const a = guardianToken(MASTER, WS, REQUEST_ID);
  assert.deepEqual(guardianToken(MASTER, WS, REQUEST_ID), a);
  assert.notEqual(guardianToken(MASTER, WS, PERSON).token, a.token);
  assert.equal(a.token.length, 22);
  assert.ok(isGuardianLink(`https://app.example/c/g/${a.token}`));
  for (const bad of [`https://app.example/c/r/${a.token}`, `https://app.example/c/g/${a.token}?x=1`, "javascript:alert(1)"]) assert.equal(isGuardianLink(bad), false, bad);
});

// ---- Staff: the person page ----

const pending = (over: Partial<GuardianRequest> = {}): GuardianRequest => ({
  id: REQUEST_ID, workspaceId: WS, personId: PERSON, eventId: EVENT_ID, createdAt: AT, expiresAt: expiryOf(new Date(NOW)).toISOString(), status: "pending",
  confirmedAt: null, receiptId: null, contact: { kind: "email", value: "kavita.patel@patel-family.example.com" }, guardian: null, handoverChannel: null, ...over,
});

test("the person page's guardian card: the status badge, the link while pending, the form when none or expired (CR1-R46.2)", () => {
  const at = new Date(NOW + DAY);
  const common = { minor: true, personStatus: "active" as const, token: ["abcdef", "ghijkl", "mnopqr", "stuv"].join(""), baseUrl: "https://app.example", personId: PERSON, at };
  assert.equal(guardianSectionView({ ...common, minor: false, request: null }), null);
  const none = guardianSectionView({ ...common, request: null, token: null });
  assert.deepEqual([none?.status, none?.badgeDetail, none?.link, none?.form?.label], [null, null, null, "Make a guardian link"]);
  const p = guardianSectionView({ ...common, request: pending() });
  assert.deepEqual([p?.status, p?.badgeDetail, p?.link, p?.form, p?.contact], ["pending", "pending", "https://app.example/c/g/abcdefghijklmnopqrstuv", null, "kavita.patel@patel-family.example.com"]);
  assert.match(p?.line ?? "", /The App sends nothing/);
  const c = guardianSectionView({ ...common, request: pending({ status: "confirmed", confirmedAt: AT, receiptId: PERSON, guardian: { name: "Kavita Patel", relation: "parent" } }) });
  assert.deepEqual([c?.status, c?.badgeDetail, c?.link, c?.form], ["confirmed", "confirmed", null, null]);
  assert.match(c?.line ?? "", /Kavita Patel \(parent\) agreed .+ to admissions follow-ups only\. No revival or marketing is ever drafted\./);
  const e = guardianSectionView({ ...common, at: new Date(NOW + 15 * DAY), request: pending() });
  assert.deepEqual([e?.status, e?.badgeDetail, e?.link, e?.form?.label], ["expired", "expired", null, "Make a new guardian link"]);
  assert.equal(guardianSectionView({ ...common, personStatus: "erased", request: null })?.form, null);
});

test("staff make a request from the guardian's contact; refusals come back as fixed codes (AC-R12.9)", async () => {
  const s = setup();
  s.g.people.set(PERSON, { name: "Aarav Patel", status: "active", minor: true });
  const deps = { store: s.g.store, ctx: async () => CTX };
  const session = { workspaceId: WS, memberId: "member-1" };
  assert.equal((await createGuardianAction(deps, session, PERSON, "not a contact")).location, `/people/${PERSON}?guardian_error=contact#guardian`);
  assert.equal((await createGuardianAction(deps, session, PERSON, "+91 99999 01055")).location, `/people/${PERSON}?guardian=created#guardian`);
  assert.equal((await createGuardianAction(deps, session, PERSON, "+91 99999 01055")).location, `/people/${PERSON}?guardian_error=pending#guardian`);
  assert.equal((await createGuardianAction(deps, session, "99999999-9999-4999-8999-999999999999", "+91 99999 01055")).location, `/people/99999999-9999-4999-8999-999999999999?guardian_error=not_minor#guardian`);
  assert.match(GUARDIAN_CREATE_ERRORS.pending, /Copy it instead/);
});

// ---- Wiring (44.2) ----

test("the guardian routes are public, rate limited per IP and per token like the other public token routes", () => {
  for (const p of ["/c/g/tok", "/api/c/g/tok"]) {
    assert.equal(needsSession(p), false, p);
    assert.equal(publicRouteToken(p), "tok", p);
  }
  const g = createEdgeGuard({ now: () => 0, ipLimit: 100, receiptLimit: 1 });
  assert.equal(g({ path: "/c/g/tok", forwardedFor: "1.1.1.1" }).allowed, true);
  assert.equal(g({ path: "/api/c/g/tok", forwardedFor: "2.2.2.2" }).status, 429, "the page and its POST route share the token's limit");
  assert.equal(g({ path: "/c/g/other", forwardedFor: "3.3.3.3" }).allowed, true);
});

const deal = (over: Partial<BoardDealInput> = {}): BoardDealInput => ({
  id: "d1", personId: PERSON, name: "Aarav Patel", status: "active", minor: true, stage: "new", valueMinor: null, closedValueMinor: null, inr: true,
  organisation: null, event: "BrightFuture College Fair", tag: null, basisValid: false, guardian: "pending",
  facts: { status: "active", hasFollowUpBasis: false, withdrawnAt: null, awaitingMyReply: false, promiseDue: null, hotAtEventWithin3Days: null, opportunity: null } as unknown as BoardDealInput["facts"],
  evidence: [], ...over,
});

test("the 'Minor · guardian request' badge shows the request's status, and the chip lists every minor, deal or not (CR1-R46.2)", () => {
  assert.equal(dealBadge({ status: "active", minor: true, basisValid: true }), "minor_guardian");
  const viewer = { role: "owner" as const, demo: false };
  for (const [g, word] of [["pending", "pending"], ["confirmed", "confirmed"], ["expired", "expired"], [null, "no link yet"]] as const) {
    assert.equal(dealCard(deal({ guardian: g }), "captured", viewer, new Date(NOW)).badgeDetail, word);
  }
  assert.equal(dealCard(deal({ minor: false, guardian: null }), "captured", viewer, new Date(NOW)).badgeDetail, null);
  const list = minorListView(
    [
      { personId: PERSON, name: "Aarav Patel", status: "active", guardian: "pending" },
      { personId: "99999999-9999-4999-8999-999999999999", name: "[erased]", status: "erased", guardian: "expired" },
    ],
    viewer,
  );
  assert.deepEqual(list.items.map((i) => [i.title, i.href, i.badgeDetail]), [["Aarav Patel", `/people/${PERSON}#guardian`, "pending"]]);
  assert.match(list.sentence, /^1 person is marked as under 18/);
  // Staff in a real workspace see "Protected contact", as on the cards (OD-P = A).
  assert.deepEqual(minorListView([{ personId: PERSON, name: "Aarav Patel", status: "active", guardian: null }], { role: "staff", demo: false }).items.map((i) => [i.title, i.href]), [["Protected contact", null]]);
  const load = { ok: true as const, ctx: CTX, deals: [deal()], stalled: new Set<string>(), minors: [{ personId: PERSON, name: "Aarav Patel", status: "active" as const, guardian: "pending" as const }] };
  assert.equal(pipelineBoardView(load, { stage: "all", chip: "all", q: "" }, viewer).minors, null);
  assert.deepEqual(pipelineBoardView(load, { stage: "all", chip: "minor", q: "" }, viewer).minors?.items.map((i) => i.title), ["Aarav Patel"]);
});

test("revival's protected list says a guardian is needed until a guardian's receipt exists (CR1-R2.3, CR1-R46.2)", () => {
  const p = { id: PERSON, name: "Aarav Patel", organisation: null, status: "active" as const, minor: true, withdrawnAt: null, withdrawnByReceipt: false };
  assert.equal(protectedReason(p, new Date(NOW)), "Marked as under 18. A guardian's consent is needed first.");
  assert.equal(MINOR_REASON, "Marked as under 18. A guardian's consent is needed first.");
  assert.equal(protectedReason({ ...p, guardianConfirmed: true, guardianAgreed: true }, new Date(NOW)), MINOR_GUARDIAN_REASON);
});

test("the admissions persona's 'minor' target opens Aarav Patel's page on the guardian card (CR1-R25.4)", async () => {
  const next = parseDemoNext("minor");
  assert.deepEqual(next, { kind: "person", key: "minor", name: "Aarav Patel", hash: "#guardian" });
  if (!next) return;
  assert.equal(await resolveDemoNext(next, { boothEvent: async () => null, personByName: async (n) => (n === "Aarav Patel" ? PERSON : null) }), `/people/${PERSON}#guardian`);
  assert.equal(await resolveDemoNext(next, { boothEvent: async () => null, personByName: async () => null }), "/people");
});

// ---- CR-02 W2-F3 (CR2-R25.1, CR2-P5): the confirmation ends in a guardian draft ----

test("a confirmation stores the guardian's sealed contact and then composes one admissions_updates draft to the guardian (CR2-R25.1)", async () => {
  const { openHandover } = await import("../../src/modules/guardian/handover.ts");
  const { GUARDIAN_UPDATE_DRAFT } = await import("../../src/views/guardian.ts");
  const s = setup();
  const token = await minorRequest(s);
  const calls: { input: Record<string, unknown>; receipts: number }[] = [];
  const deps: GuardianPageDeps = {
    ...s.page,
    compose: {
      draft: async (input) => {
        // After the commit: the guardian's receipt is already on the ledger when the draft is composed.
        calls.push({ input: { ...input }, receipts: (await s.b.store.allReceipts(WS)).length });
        return { ok: false, blocked: { reason: "minor", message: "No draft was made." } };
      },
    },
  };
  const r = await confirmGuardian(deps, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes", website: "" });
  assert.match(r.location, /\?receipt=/, "a refused draft never undoes the confirmation");
  assert.deepEqual(calls, [
    {
      input: { personId: PERSON, purpose: "admissions_updates", channel: "email", origin: "guardian", body: GUARDIAN_UPDATE_DRAFT.body, subject: GUARDIAN_UPDATE_DRAFT.subject, actor: `guardian:${REQUEST_ID}` },
      receipts: 1,
    },
  ]);
  const req = s.g.rows.get(REQUEST_ID);
  assert.equal(req?.handoverChannel, "email");
  const box = s.g.handovers.get(REQUEST_ID) ?? "";
  assert.ok(box.startsWith("v1.") && !box.includes("kavita"), "the contact is stored sealed");
  assert.deepEqual(openHandover(MASTER, WS, REQUEST_ID, box), { kind: "email", value: "kavita.patel@patel-family.example.com" });
});

test("a draft step that throws is reported and the confirmation still stands; a lost race composes nothing", async () => {
  const s = setup();
  const token = await minorRequest(s);
  const failures: unknown[] = [];
  const deps: GuardianPageDeps = { ...s.page, compose: { draft: async () => Promise.reject(new Error("down")), failed: (e) => failures.push(e) } };
  assert.match((await confirmGuardian(deps, token, { guardianName: "Kavita Patel", relation: "parent", agree: "yes" })).location, /\?receipt=/);
  assert.equal(failures.length, 1);
  assert.equal(s.g.rows.get(REQUEST_ID)?.status, "confirmed");
  const t = setup();
  const token2 = await minorRequest(t);
  let composed = 0;
  const racing: GuardianPageDeps = { ...t.page, store: { ...t.page.store, markConfirmed: async () => false }, compose: { draft: async () => ((composed += 1), { ok: false, blocked: { reason: "minor", message: "x" } }) } };
  await confirmGuardian(racing, token2, { guardianName: "Kavita Patel", relation: "parent", agree: "yes" });
  assert.equal(composed, 0);
});
