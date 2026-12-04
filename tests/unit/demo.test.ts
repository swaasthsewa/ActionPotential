// Demo_Service personas and Demo_Copies (task 25.2) and Demo_Actions (task 25.3), over in-memory ports. CR1-R49.1 (CR-01 18.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEMO_PERSONAS, PERSONA_ROLES, eventKeysFor, planDemoCopy, signInAsPersona, type DemoCopyPlan, type DemoStore } from "../../src/modules/demo/index.ts";
import {
  DEMO_ACTIONS, DEMO_ACTION_LABELS, DEMO_FOLLOW_UP, importSampleChat, importSampleMailbox, simulateVisitorConsent, tamperWithLedger, withdrawAsVisitor,
  type DemoActionDeps,
} from "../../src/modules/demo/actions.ts";
import { buildSeed } from "../../seed/index.ts";
import { demoErrorText, demoPageView, PERSONA_HINTS, runDemoAction } from "../../src/views/demo.ts";
import { parseDemoNext, reusesCopy } from "../../src/views/demo-next.ts";
import { navLinks } from "../../components/nav-model.ts";
import { isOwnerPage, STAFF_ACTIONS } from "../../src/platform/auth/roles.ts";
import { campaignOwnerOnly } from "../../src/views/campaigns.ts";
import { readFileSync } from "node:fs";
import { createKeyService } from "../../src/platform/keys/index.ts";
import { eventToken, STANDARD_NOTICE, type EventRow } from "../../src/views/events.ts";
import type { EventContext, ReceiptDeps, TokenKind, VisitorDeps } from "../../src/views/public-consent.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { createComposer } from "../../src/modules/drafts/compose.ts";
import { CTX, WS } from "./consent-fakes.ts";

const AT = new Date("2026-12-01T09:00:00.000Z");
const MASTER = "test-master-key-not-a-secret";
const POW_KEY = "test-pow-key-for-unit-tests";

let idn = 0;
const planDeps = () => ({ masterKey: MASTER, system: () => AT, newId: () => `00000000-0000-4000-8000-${String(++idn).padStart(12, "0")}` });

function memoryDemoStore() {
  const plans: DemoCopyPlan[] = [];
  const sessions: { userId: string; tokenHash: string; expiresAt: Date }[] = [];
  const store: DemoStore = {
    create: async (p) => void plans.push(p),
    createSession: async (userId, tokenHash, expiresAt) => void sessions.push({ userId, tokenHash, expiresAt }),
  };
  return { store, plans, sessions };
}

// ---------- 25.2 personas and copies ----------
test("each persona opens a private Sandbox_Mode copy that expires in 24 hours with dates relative to the Clock (AC-R13.2a, AC-R13.8)", () => {
  for (const persona of DEMO_PERSONAS) {
    const plan = planDemoCopy(persona, { clockOffsetDays: 0 }, planDeps());
    assert.equal(plan.persona, persona);
    assert.equal(plan.workspace.name, "Sharma Educational Supplies");
    assert.equal(plan.workspace.sandbox, true);
    assert.equal(plan.workspace.demoExpiresAt, "2026-12-02T09:00:00.000Z");
    assert.equal(plan.member.role, PERSONA_ROLES[persona]);
    assert.match(plan.member.email, /@demo\.test$/);
    assert.ok(plan.events.length > 0);
  }
  const owner = planDemoCopy("owner", { clockOffsetDays: 0 }, planDeps());
  assert.equal(owner.events.find((e) => e.key === "expo")!.endsOn, "2026-11-30");
  const moved = planDemoCopy("owner", { clockOffsetDays: 0 }, { ...planDeps(), system: () => new Date(AT.getTime() + 20 * 86_400_000) });
  assert.equal(moved.events.find((e) => e.key === "expo")!.endsOn, "2026-12-20");
});

test("the offset of the Clock moves the copy's dates", () => {
  const plan = planDemoCopy("owner", { clockOffsetDays: 3 }, planDeps());
  assert.equal(plan.events.find((e) => e.key === "expo")!.endsOn, "2026-12-03");
  assert.equal(plan.workspace.demoExpiresAt, "2026-12-05T09:00:00.000Z");
});

test("the admissions officer gets the institutional Event and the college fair, and the owner also holds the stalled deal (AC-R13.2c, CR1-R46.2)", () => {
  const officer = planDemoCopy("admissions_officer", { clockOffsetDays: 0 }, planDeps());
  assert.deepEqual(officer.events.map((e) => e.kind), ["institutional", "college_fair"]);
  // The college fair carries its template's notice (AC-R2.4b).
  assert.match(officer.events.find((e) => e.kind === "college_fair")?.noticeText ?? "", /If you are under 18/);
  assert.deepEqual(eventKeysFor("booth_staff"), ["expo", "earlier_expo"]);
  assert.equal(officer.stalledDeal, null);
  const owner = planDemoCopy("owner", { clockOffsetDays: 0 }, planDeps());
  assert.equal(owner.stalledDeal!.summary, "Went quiet after the price, 4 months ago, score 82.");
  assert.ok(owner.events.some((e) => e.captures.some((c) => c.name === "Priya Nair")));
});

test("the owner's copy holds every dashboard case, the admissions officer's only the minor, booth staff none (CR1-R49.1, CR1-R46.2)", () => {
  const owner = planDemoCopy("owner", { clockOffsetDays: 0 }, planDeps());
  assert.deepEqual(owner.cases.map((c) => c.key), ["withdrawn_quoted", "minor_guardian", "won_deal", "owes_reply", "hot_capture"]);
  assert.deepEqual(owner.events.map((e) => e.key), ["expo", "earlier_expo", "open_house", "mumbai_expo", "college_fair"]);
  // Every Event a case names is in the owner's copy, so the copy writer can place each capture and booth form.
  for (const c of owner.cases) {
    if (c.source.kind === "conversation") continue;
    const key = c.source.event;
    assert.ok(owner.events.some((e) => e.key === key), c.key);
  }
  const staff = planDemoCopy("booth_staff", { clockOffsetDays: 0 }, planDeps());
  assert.deepEqual(staff.cases, []);
  assert.deepEqual(staff.events.map((e) => e.key), eventKeysFor("booth_staff"));
  const officer = planDemoCopy("admissions_officer", { clockOffsetDays: 0 }, planDeps());
  assert.deepEqual(officer.cases.map((c) => c.key), ["minor_guardian"]);
  assert.deepEqual(officer.events.map((e) => e.key), eventKeysFor("admissions_officer"));
  assert.deepEqual(eventKeysFor("admissions_officer"), ["open_house", "college_fair"]);
});

test("the plan carries no payment details (AC-R49.6)", () => {
  const text = JSON.stringify(planDemoCopy("owner", { clockOffsetDays: 0 }, planDeps()), (_k, v) => (Buffer.isBuffer(v) || v?.type === "Buffer" ? "" : v));
  assert.ok(!/card number|cvv|payment|billing|stripe|razorpay/i.test(text));
});

test("every event token derives from the copy's own workspace id, so tokens differ between copies", () => {
  const a = planDemoCopy("owner", { clockOffsetDays: 0 }, planDeps());
  const b = planDemoCopy("owner", { clockOffsetDays: 0 }, planDeps());
  assert.deepEqual(a.events[0]!.tokenHash, eventToken(MASTER, a.workspace.id, a.events[0]!.id).hash);
  assert.notDeepEqual(a.events[0]!.tokenHash, b.events[0]!.tokenHash);
});

test("two sign-ins give two isolated copies with different signing key ids and derived keys (AC-R27.6, AC-R46.1)", async () => {
  const { store, plans, sessions } = memoryDemoStore();
  const deps = { masterKey: MASTER, system: () => AT };
  const one = await signInAsPersona(store, "owner", deps);
  const two = await signInAsPersona(store, "owner", deps);
  assert.equal(plans.length, 2);
  assert.notEqual(one.plan.workspace.id, two.plan.workspace.id);
  assert.notEqual(one.plan.workspace.signingKeyId, two.plan.workspace.signingKeyId);
  assert.notEqual(one.plan.member.userId, two.plan.member.userId);
  const keys = createKeyService(MASTER);
  const pem = (p: DemoCopyPlan) => keys.publicKey(p.workspace.id, p.workspace.signingKeyId).export({ type: "spki", format: "pem" }).toString();
  assert.notEqual(pem(one.plan), pem(two.plan));
  // Not even the same key id in another workspace gives the same key.
  assert.notEqual(pem(one.plan), keys.publicKey(two.plan.workspace.id, one.plan.workspace.signingKeyId).export({ type: "spki", format: "pem" }).toString());
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0]!.userId, one.plan.member.userId);
  assert.equal(sessions[0]!.tokenHash, one.session.tokenHash);
  assert.equal(one.location, "/");
});

test("sign-in refuses an unknown persona and writes nothing", async () => {
  const { store, plans } = memoryDemoStore();
  await assert.rejects(signInAsPersona(store, "admin", { masterKey: MASTER }), /unknown demo persona/);
  assert.equal(plans.length, 0);
});

// ---------- 25.3 actions ----------
const EVENT_ID = "55555555-5555-4555-8555-555555555555";
function actionSetup() {
  const b = buildDrafts({ at: "2026-12-01T09:00:00.000Z", people: [] });
  const tokens = new Map<string, { workspaceId: string; targetId: string }>();
  const key = (k: TokenKind, h: Buffer) => `${k}:${h.toString("hex")}`;
  const booth = eventToken(MASTER, WS, EVENT_ID).token;
  tokens.set(key("visitor_form", hashToken(booth)), { workspaceId: WS, targetId: EVENT_ID });
  const resolver = { resolve: async (k: TokenKind, h: Buffer) => tokens.get(key(k, h)) ?? null };
  const ev: EventRow = { id: EVENT_ID, name: "Delhi Stationery Expo", kind: "trade_show", venue: "Hall 3", startsOn: "2026-11-30", endsOn: "2026-12-01", noticeText: STANDARD_NOTICE, noticeVersion: "n1-abc", createdAt: "2026-11-01T00:00:00.000Z" };
  const ec: EventContext = { event: ev, business: { name: "Sharma Educational Supplies", grievanceContact: "help@sharma-supplies.test", signingKeyId: "k1", ctx: CTX } };
  const loadEvent = async (ws: string, id: string) => (ws === WS && id === EVENT_ID ? ec : null);
  let n = 0;
  const byKey = new Map<string, string>();
  const visitor: VisitorDeps = {
    resolver,
    loadEvent,
    people: {
      ensure: async (_ws, p) => {
        const k = p.email ?? p.phone ?? p.name;
        if (!byKey.has(k)) {
          const id = `77777777-7777-4777-8777-${String(++n).padStart(12, "0")}`;
          byKey.set(k, id);
          b.peopleRows.set(id, { id, status: "active", phoneE164: p.phone, email: p.email });
        }
        return byKey.get(k)!;
      },
    },
    recorderFor: () => b.recorder,
    issueReceiptToken: async (ws, receiptId, hash) => void tokens.set(key("receipt", hash), { workspaceId: ws, targetId: receiptId }),
    tx: b.tx,
    powSecret: POW_KEY,
    nowMs: () => AT.getTime(),
  };
  const receipt: ReceiptDeps = {
    resolver,
    consent: b.store,
    receiptById: async (ws, id) => (await b.store.allReceipts(ws)).find((r) => r.id === id) ?? null,
    business: async () => ec.business,
    loadEvent,
    withdrawal: b.withdrawal,
  };
  const imports: string[] = [];
  const deps: DemoActionDeps = {
    seed: buildSeed(AT),
    importer: {
      importChat: async (_c, name, text) => (imports.push(`chat:${name}:${text.length}`), { importId: "imp-chat" }),
      importMailbox: async (_c, name, mbox) => (imports.push(`mail:${name}:${mbox.length}`), { importId: "imp-mail" }),
    },
    visitor,
    receipt,
    compose: createComposer({ drafts: b.drafts, gate: b.gate, people: b.people, ownIdentifiers: async () => ({ phones: [], emails: [], gstins: [], skus: [] }), saidNo: async () => false }),
    consent: b.store,
    exporter: b.exporter,
    verifier: b.verifier,
    boothToken: async () => booth,
    powSecret: POW_KEY,
    nowMs: () => AT.getTime(),
  };
  return { b, deps, imports };
}

test("the six Demo_Actions are named as the spec words them (AC-R13.3a, CR2-R22.2)", () => {
  assert.deepEqual(DEMO_ACTIONS.map((a) => DEMO_ACTION_LABELS[a]), [
    "Import the sample WhatsApp chat",
    "Import the sample mailbox",
    "Simulate a visitor consenting at the booth",
    "Withdraw as a visitor",
    "Tamper with the ledger",
    "Upload 12 sample cards",
  ]);
});

test("Upload 12 sample cards opens the batch the cards port starts, for any role, and maps its refusals (CR-02 W2-E6)", async () => {
  const { deps } = actionSetup();
  const calls: string[] = [];
  const withCards = (r: { ok: true; location: string } | { ok: false; code: "not_demo" | "no_event" }): DemoActionDeps => ({ ...deps, sampleCards: async (c) => (calls.push(c.workspaceId), r) });
  assert.deepEqual(await runDemoAction("upload_sample_cards", "staff", CTX, withCards({ ok: true, location: "/events/e1/cards/b1" }), null), { ok: true, location: "/events/e1/cards/b1" });
  assert.deepEqual(await runDemoAction("upload_sample_cards", "owner", CTX, withCards({ ok: false, code: "no_event" }), null), { ok: false, code: "no_event" });
  assert.deepEqual(await runDemoAction("upload_sample_cards", "owner", CTX, withCards({ ok: false, code: "not_demo" }), null), { ok: false, code: "not_demo" });
  assert.deepEqual(calls, [WS, WS, WS]);
  assert.deepEqual(await runDemoAction("upload_sample_cards", "owner", CTX, deps, null), { ok: false, code: "failed" }, "a process that wires no cards port");
  assert.ok(demoErrorText("no_event")?.startsWith("This demo copy has no event"));
});

test("importing the sample chat and mailbox sends the seed files through the importer (AC-R46.2, AC-R46.3)", async () => {
  const { deps, imports } = actionSetup();
  const chat = await importSampleChat(deps, CTX);
  assert.deepEqual(chat, { ok: true, importId: "imp-chat", messages: 600, location: "/imports/imp-chat" });
  const mail = await importSampleMailbox(deps, CTX);
  assert.ok(mail.ok && mail.mails === 140 && mail.newsletters === 96 && mail.threads === 9);
  assert.equal(imports.length, 2);
  assert.ok(imports[0]!.startsWith("chat:whatsapp-sample-chat.txt:") && imports[1]!.startsWith("mail:mailbox-sample.mbox:"));
});

test("a visitor consenting makes a person, a receipt, a waiting follow-up Draft and the Receipt_Page link (AC-R13.3d, AC-R46.9)", async () => {
  const { b, deps } = actionSetup();
  const r = await simulateVisitorConsent(deps, CTX);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.match(r.location, /^\/c\/r\/[A-Za-z0-9_-]+$/);
  assert.equal(r.draft.status, "waiting");
  assert.equal(r.draft.personId, r.personId);
  assert.ok(r.draft.body.startsWith(DEMO_FOLLOW_UP));
  assert.ok((await b.store.allReceipts(WS)).length >= 1);
  assert.deepEqual(b.sent, []);
  // The Receipt_Page path resolves to that visitor's receipt.
  const found = await deps.visitor.resolver.resolve("receipt", hashToken(r.receiptToken));
  assert.ok(found);
});

test("withdrawing as the visitor blocks the waiting Draft in the same request and the gate then refuses a new one (AC-R46.9)", async () => {
  const { b, deps } = actionSetup();
  const c = await simulateVisitorConsent(deps, CTX);
  assert.ok(c.ok);
  if (!c.ok) return;
  const w = await withdrawAsVisitor(deps, c.receiptToken);
  assert.ok(w.ok);
  assert.match(w.ok ? w.location : "", /withdrawn=all/);
  const draft = b.draftRows.get(c.draft.id)!;
  assert.equal(draft.status, "blocked");
  assert.match(draft.blockedReason ?? "", /^Withdrawn on /);
  // CR2-P2: the gate now refuses a new one, and no blocked draft is stored.
  const again = await deps.compose({ personId: c.personId, purpose: "follow_up", channel: "email", origin: "demo", body: "Hello again" }, CTX);
  assert.equal(again.ok ? null : again.blocked.reason, "withdrawn");
});

test("withdrawing with an unknown link says so and changes nothing", async () => {
  const { b, deps } = actionSetup();
  const w = await withdrawAsVisitor(deps, "not-a-real-token-0123456789");
  assert.equal(w.ok, false);
  assert.equal((await b.store.allEvents(WS)).length, 0);
});

test("tamper changes one event in the exported file, the verifier names it, and the stored ledger is unchanged (AC-R13.5, AC-R26.4, AC-R46.10)", async () => {
  const { b, deps } = actionSetup();
  const c = await simulateVisitorConsent(deps, CTX);
  assert.ok(c.ok);
  const snapshot = JSON.stringify([await b.store.allEvents(WS), await b.store.allReceipts(WS)]);
  const t = await tamperWithLedger(deps, CTX);
  assert.ok(t.ok);
  if (!t.ok) return;
  assert.equal(t.before.ok, true);
  assert.equal(t.verification.ok, false);
  assert.equal(t.verification.firstBreakSeq, t.changed.seq);
  assert.ok(t.verification.reason.length > 0);
  assert.equal(JSON.stringify([await b.store.allEvents(WS), await b.store.allReceipts(WS)]), snapshot);
  // The stored ledger still verifies after the action.
  assert.deepEqual(await b.verifier.verifyStored(CTX), { ok: true, keysTrusted: true });
  assert.equal(t.storedEvents, (await b.store.allEvents(WS)).length);
});

test("tamper on an empty ledger says what to do first and writes nothing", async () => {
  const { b, deps } = actionSetup();
  const t = await tamperWithLedger(deps, CTX);
  assert.equal(t.ok, false);
  assert.match(t.ok ? "" : t.message, /Simulate a visitor consenting/);
  assert.equal((await b.store.allEvents(WS)).length, 0);
});

test("tamper works for a ledger with several events, whichever event is changed", async () => {
  const { b, deps } = actionSetup();
  await simulateVisitorConsent(deps, CTX);
  const second = await simulateVisitorConsent(deps, CTX);
  assert.ok(second.ok);
  if (second.ok) await withdrawAsVisitor(deps, second.receiptToken);
  const t = await tamperWithLedger(deps, CTX);
  assert.ok(t.ok && !t.verification.ok && t.verification.firstBreakSeq === t.changed.seq);
  assert.ok((await b.store.allEvents(WS)).length >= 3);
});

// ---------- W5-03 (CR2-R32.7): /demo for each viewer ----------
test("W5-03: in a demo copy the persona buttons start a fresh copy, with one line under them; a visitor and a member see them as before (CR2-R32.7)", () => {
  const visitor = demoPageView(true, "visitor");
  assert.deepEqual(visitor.personas.map((p) => p.button), ["Sign in as owner", "Sign in as booth staff", "Sign in as admissions officer"]);
  assert.equal(visitor.replaces, null);
  assert.equal(visitor.carriesNext, true, "a visitor's sign-in still opens the page `next` names");
  assert.deepEqual(demoPageView(true, "member"), visitor, "a member of a real workspace is unchanged");
  assert.deepEqual(demoPageView(true), visitor, "the default viewer is a visitor");

  const copy = demoPageView(true, "copy");
  assert.deepEqual(copy.personas.map((p) => p.button), ["Start a fresh copy as owner", "Start a fresh copy as booth staff", "Start a fresh copy as admissions officer"]);
  assert.equal(copy.replaces, "This replaces your current demo copy.");
  // Each button makes a new copy, so a `next` from the link is not carried (with `next`, the owner sign-in would keep the
  // current copy). W6-04: the staff buttons still send their own "expo", which never keeps a copy (reusesCopy is owner only).
  assert.equal(copy.carriesNext, false);
  assert.equal(copy.sentence, visitor.sentence);
  assert.deepEqual(copy.personas.map((p) => [p.persona, p.label, p.hint]), visitor.personas.map((p) => [p.persona, p.label, p.hint]));

  const off = demoPageView(false, "copy");
  assert.equal(off.enabled, false);
  assert.equal(off.replaces, null, "no buttons, so no line under them");
});

// ---------- W6-04 (CR2-R32.9): the staff cards say what is true, and their buttons open Expo Mode ----------
test("W6-04: the booth staff and admissions officer buttons start the copy in Expo Mode, as a visitor and in a copy; the owner's carry nothing (CR2-R32.9)", () => {
  for (const viewer of ["visitor", "member", "copy"] as const) {
    const view = demoPageView(true, viewer);
    assert.deepEqual(view.personas.map((p) => [p.persona, p.next]), [["owner", null], ["booth_staff", "expo"], ["admissions_officer", "expo"]], viewer);
  }
  // "expo" is on the sign-in allow-list, and a staff persona with `next` always makes a new copy.
  assert.deepEqual(parseDemoNext("expo"), { kind: "expo" });
  for (const persona of ["booth_staff", "admissions_officer"]) {
    assert.equal(reusesCopy({ persona, next: { kind: "expo" }, member: { role: "owner", demoCopy: true } }), false, persona);
  }
  // The page sends a `next` carried by the link first, then the persona's own; the owner button in a copy sends none.
  const page = readFileSync("app/demo/page.tsx", "utf8");
  assert.match(page, /const sent = next \?\? p\.next;/);
  assert.match(page, /\{sent \? <input type="hidden" name="next" value=\{sent\} \/> : null\}/);
});

test("W6-04: the staff cards name only the pages staff cannot open (CR2-R32.9, AC-R35.2)", () => {
  const ending = "Sees the team's people and deals, with no settings, campaigns or consent ledger.";
  assert.equal(PERSONA_HINTS.booth_staff, `Opens Expo Mode to capture cards at the booth. ${ending}`);
  assert.equal(
    PERSONA_HINTS.admissions_officer,
    `Runs a school open house and a college fair, and opens Expo Mode at the fair, where students under 18 need a guardian's consent first. ${ending}`,
  );
  for (const p of ["booth_staff", "admissions_officer"] as const) assert.doesNotMatch(PERSONA_HINTS[p], /owner pages/, p);
  // Staff open People, Pipeline and Imports from their nav; settings (/admin), campaigns and the consent ledger are refused.
  const staffNav = navLinks("staff", "/").map((l) => l.href);
  for (const href of ["/people", "/pipeline", "/imports"]) assert.ok(staffNav.includes(href), href);
  for (const href of ["/admin", "/campaigns", "/consent"]) assert.ok(!staffNav.includes(href), href);
  assert.ok(isOwnerPage("/admin") && isOwnerPage("/consent"));
  assert.notEqual(campaignOwnerOnly("staff"), null);
  assert.ok(STAFF_ACTIONS.includes("import"), "staff may import, so the cards do not say imports are closed");
});
