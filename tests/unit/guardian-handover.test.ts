// CR-02 W2-F3 (CR2-R25.1, CR2-R25.2, CR2-P5; decision D4 = A): the guardian's sealed hand-over contact, the hand-over link to
// the guardian (never the minor), the Consent_Gate's "guardian" use for admissions_updates, the guardian draft's fixed text,
// the person page's "Draft admissions update" action and its view. In-memory fakes; the Postgres side is
// guardian-handover-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { guardianHandoverLink, HandoverSecretError, openHandover, sealedHandover, sealHandover } from "../../src/modules/guardian/handover.ts";
import { createConsentGate, GUARDIAN_DRAFT_PURPOSE, MINOR_GATE_REASONS, NOT_A_MINOR_REASON } from "../../src/modules/consent/gate/index.ts";
import { reasonOfGate } from "../../src/modules/drafts/compose.ts";
import { numbersIn } from "../../src/platform/ai-gateway/draft-guard.ts";
import {
  composeGuardianDraft,
  GUARDIAN_UPDATE_DRAFT,
  GUARDIAN_UPDATE_LABEL,
  GUARDIAN_UPDATE_NOTICES,
  guardianSectionView,
  guardianUpdateAction,
  guardianUpdateNotice,
  type GuardianCompose,
} from "../../src/views/guardian.ts";
import { expiryOf, type GuardianRequest } from "../../src/modules/guardian/index.ts";
import type { ComposeDraftInput } from "../../src/modules/drafts/contracts.ts";
import type { ConsentPurpose } from "../../src/modules/consent/types.ts";
import { build, CTX, PERSON, WS, WS2 } from "./consent-fakes.ts";

const MASTER = ["test", "master", "key", "not", "a", "secret"].join("-");
const REQUEST = "77777777-7777-4777-8777-777777777777";
const OTHER_REQUEST = "77777777-7777-4777-8777-000000000001";
const GUARDIAN_EMAIL = { kind: "email" as const, value: "kavita.patel@patel-family.example.com" };
const GUARDIAN_PHONE = { kind: "phone" as const, value: "+919999901061" };

test("the guardian's contact is sealed per request and opens only with the same key, workspace and request (CR2-R25.1)", () => {
  const box = sealHandover(MASTER, WS, REQUEST, GUARDIAN_EMAIL);
  assert.match(box, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(!box.includes("kavita"), "the contact is not in the box in clear");
  assert.deepEqual(openHandover(MASTER, WS, REQUEST, box), GUARDIAN_EMAIL);
  assert.notEqual(sealHandover(MASTER, WS, REQUEST, GUARDIAN_EMAIL), box, "a fresh IV each time");
  assert.deepEqual(openHandover(MASTER, WS, REQUEST, sealHandover(MASTER, WS, REQUEST, GUARDIAN_PHONE)), GUARDIAN_PHONE);
  for (const [why, open] of [
    ["another request", () => openHandover(MASTER, WS, OTHER_REQUEST, box)],
    ["another workspace", () => openHandover(MASTER, WS2, REQUEST, box)],
    ["another key", () => openHandover(`${MASTER}-2`, WS, REQUEST, box)],
    ["a changed box", () => openHandover(MASTER, WS, REQUEST, `${box.slice(0, -2)}AA`)],
    ["not a box", () => openHandover(MASTER, WS, REQUEST, "v2.a.b.c")],
  ] as const) {
    assert.throws(open, HandoverSecretError, why);
  }
  assert.ok(!new HandoverSecretError().message.includes(MASTER), "the error names no key, box or contact");
  assert.equal(sealedHandover(MASTER, WS, REQUEST, GUARDIAN_PHONE).channel, "whatsapp", "a phone hands over on WhatsApp");
  assert.equal(sealedHandover(MASTER, WS, REQUEST, GUARDIAN_EMAIL).channel, "email");
});

test("the hand-over link opens the guardian's own WhatsApp chat or mail, and a channel mismatch is refused (CR2-R25.2)", () => {
  const draft = { body: "Thank you for agreeing.\n\n---\nTo stop further messages, open your receipt and withdraw: https://app.example/c/r/x", subject: "Admissions updates" };
  const wa = guardianHandoverLink({ channel: "whatsapp", contact: GUARDIAN_PHONE }, { ...draft, channel: "whatsapp", subject: null });
  assert.equal(new URL(wa).origin + new URL(wa).pathname, "https://wa.me/919999901061");
  assert.equal(new URL(wa).searchParams.get("text"), draft.body);
  const mail = guardianHandoverLink({ channel: "email", contact: GUARDIAN_EMAIL }, { ...draft, channel: "email" });
  assert.match(mail, /^mailto:kavita\.patel@patel-family\.example\.com\?subject=Admissions%20updates&body=/);
  assert.throws(() => guardianHandoverLink({ channel: "email", contact: GUARDIAN_EMAIL }, { ...draft, channel: "whatsapp" }), /not the guardian's/);
});

const base = { personId: PERSON, noticeVersion: "n1-fair", personal: { name: "Aarav Patel" } };
const guardianReceipt = (b: ReturnType<typeof build>, channel: "email" | "whatsapp" = "email") =>
  b.recorder.recordGuardianLink({ ...base, channel, requestId: REQUEST, guardian: { name: "Kavita Patel", relation: "parent" } }, CTX);

test("the gate allows admissions_updates to a minor only as a guardian draft under the guardian's receipt on its channel (CR2-R25.1)", async () => {
  const b = build();
  b.minors.add(PERSON);
  const ask = (channel: "email" | "whatsapp", use?: "guardian" | "revival", purpose: ConsentPurpose = GUARDIAN_DRAFT_PURPOSE) =>
    b.gate.allow({ personId: PERSON, purpose, channel, ...(use ? { use } : {}) }, CTX);
  assert.deepEqual(await ask("email", "guardian"), { allowed: false, reason: MINOR_GATE_REASONS.no_guardian }, "no guardian yet");
  await guardianReceipt(b, "email");
  assert.deepEqual(await ask("email", "guardian"), { allowed: true });
  assert.deepEqual(await ask("whatsapp", "guardian"), { allowed: false, reason: "no consent receipt for this channel" });
  assert.deepEqual(await ask("email"), { allowed: false, reason: MINOR_GATE_REASONS.purpose }, "not addressed to the guardian");
  assert.deepEqual(await ask("email", "revival"), { allowed: false, reason: MINOR_GATE_REASONS.revival }, "revival stays blocked");
  assert.deepEqual(await ask("email", "guardian", "marketing_email"), { allowed: false, reason: MINOR_GATE_REASONS.purpose }, "only admissions");
  assert.deepEqual(await ask("email", "guardian", "follow_up"), { allowed: true }, "the guardian's own purpose stays allowed");
  // Withdrawing the guardian's purpose ends the guardian draft too.
  await b.recorder.recordWithdrawal({ personId: PERSON, purpose: "follow_up", actor: `person:${PERSON}` }, CTX);
  assert.deepEqual(await ask("email", "guardian"), { allowed: false, reason: "consent was withdrawn for this purpose" });
  assert.equal(reasonOfGate("consent was withdrawn for this purpose"), "withdrawn");
});

test("a guardian draft is refused for a person who is not marked as under 18, whatever they agreed to", async () => {
  const b = build();
  await b.recorder.recordSelfQr({ ...base, ticks: [{ purpose: "admissions_updates", channel: "email" }] }, CTX);
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "admissions_updates", channel: "email" }, CTX), { allowed: true }, "an adult's own admissions opt-in is unchanged");
  assert.deepEqual(await b.gate.allow({ personId: PERSON, purpose: "admissions_updates", channel: "email", use: "guardian" }, CTX), { allowed: false, reason: NOT_A_MINOR_REASON });
  assert.equal(reasonOfGate(NOT_A_MINOR_REASON), "no_basis");
  const broken = createConsentGate({ store: { ...b.store, isMinor: async () => Promise.reject(new Error("down")) } });
  assert.deepEqual(await broken.allow({ personId: PERSON, purpose: "admissions_updates", channel: "email", use: "guardian" }, CTX), { allowed: false, reason: "consent could not be checked" });
});

test("the guardian draft: admissions_updates, origin guardian, the guardian's channel, a fixed text with no number or name", async () => {
  assert.deepEqual(numbersIn(`${GUARDIAN_UPDATE_DRAFT.subject}\n${GUARDIAN_UPDATE_DRAFT.body}`), []);
  assert.ok(!/Aarav|Kavita/.test(GUARDIAN_UPDATE_DRAFT.body));
  const calls: ComposeDraftInput[] = [];
  const ok: GuardianCompose = {
    draft: async (input) => {
      calls.push(input);
      return { ok: true, draft: { id: "d1" } as never };
    },
  };
  assert.deepEqual(await composeGuardianDraft(ok, PERSON, "email", CTX, "guardian:x"), { outcome: "made", channel: "email", draftId: "d1" });
  assert.deepEqual(await composeGuardianDraft(ok, PERSON, "whatsapp", CTX), { outcome: "made", channel: "whatsapp", draftId: "d1" });
  assert.deepEqual(calls, [
    { personId: PERSON, purpose: "admissions_updates", channel: "email", origin: "guardian", body: GUARDIAN_UPDATE_DRAFT.body, subject: GUARDIAN_UPDATE_DRAFT.subject, actor: "guardian:x" },
    { personId: PERSON, purpose: "admissions_updates", channel: "whatsapp", origin: "guardian", body: GUARDIAN_UPDATE_DRAFT.body },
  ]);
  const refused: GuardianCompose = { draft: async () => ({ ok: false, blocked: { reason: "withdrawn", message: "No draft was made." } }) };
  assert.deepEqual(await composeGuardianDraft(refused, PERSON, "email", CTX), { outcome: "blocked", channel: "email", reason: "withdrawn" });
  const failures: unknown[] = [];
  const throwing: GuardianCompose = { draft: async () => Promise.reject(new Error("db down")), failed: (e) => failures.push(e) };
  assert.deepEqual(await composeGuardianDraft(throwing, PERSON, "email", CTX), { outcome: "failed", channel: "email" });
  assert.equal(failures.length, 1);
});

const NOW = Date.parse("2026-12-02T08:00:00.000Z");
const request = (over: Partial<GuardianRequest> = {}): GuardianRequest => ({
  id: REQUEST, workspaceId: WS, personId: PERSON, eventId: null, createdAt: new Date(NOW).toISOString(), expiresAt: expiryOf(new Date(NOW)).toISOString(),
  status: "confirmed", confirmedAt: new Date(NOW + 1000).toISOString(), receiptId: "r1", contact: GUARDIAN_EMAIL,
  guardian: { name: "Kavita Patel", relation: "parent" }, handoverChannel: "email", ...over,
});

test("the person page offers 'Draft admissions update' only for a confirmed guardian with a hand-over contact", () => {
  const common = { minor: true, personStatus: "active" as const, token: null, baseUrl: "https://app.example", personId: PERSON, at: new Date(NOW + 2000) };
  const view = guardianSectionView({ ...common, request: request() });
  assert.deepEqual(view?.update, {
    action: `/api/people/${PERSON}/guardian/update`,
    label: GUARDIAN_UPDATE_LABEL,
    note: "The draft goes to Kavita Patel (parent) on email, never to the student. It waits on the Approval desk; nothing is sent.",
  });
  assert.equal(guardianSectionView({ ...common, request: request({ handoverChannel: null }) })?.update, null, "confirmed before 0041, or erased");
  assert.equal(guardianSectionView({ ...common, personStatus: "withdrawn", request: request() })?.update, null);
  assert.equal(guardianSectionView({ ...common, request: request({ status: "pending", confirmedAt: null, receiptId: null, guardian: null, handoverChannel: null }) })?.update, null);
  assert.match(guardianSectionView({ ...common, request: request({ guardian: { name: null, relation: "parent" } }) })?.update?.note ?? "", /^The draft goes to their parent on email/);
});

test("POST /api/people/[id]/guardian/update: one waiting guardian draft at a time, fixed codes for every answer", async () => {
  const session = { workspaceId: WS, memberId: "44444444-4444-4444-8444-444444444444" };
  const made: ComposeDraftInput[] = [];
  const deps = (over: { latest?: GuardianRequest | null; drafts?: { purpose: string; status: string; origin: string }[]; result?: "ok" | "blocked" | "throw" } = {}) => ({
    store: { latestFor: async () => (over.latest === undefined ? request() : over.latest) },
    ctx: async () => CTX,
    existing: async () => (over.drafts ?? []) as never,
    compose: {
      draft: async (input: ComposeDraftInput) => {
        made.push(input);
        if (over.result === "throw") throw new Error("db down");
        return over.result === "blocked" ? { ok: false as const, blocked: { reason: "withdrawn" as const, message: "No." } } : { ok: true as const, draft: { id: "d1" } as never };
      },
    },
  });
  const page = `/people/${PERSON}`;
  assert.deepEqual(await guardianUpdateAction(deps(), session, PERSON), { location: `${page}?guardian_update=made#guardian` });
  assert.deepEqual([made[0]?.origin, made[0]?.purpose, made[0]?.channel, made[0]?.actor], ["guardian", "admissions_updates", "email", session.memberId]);
  assert.deepEqual(await guardianUpdateAction(deps({ latest: null }), session, PERSON), { location: `${page}?guardian_update=not_confirmed#guardian` });
  assert.deepEqual(await guardianUpdateAction(deps({ latest: request({ handoverChannel: null }) }), session, PERSON), { location: `${page}?guardian_update=not_confirmed#guardian` });
  assert.deepEqual(
    await guardianUpdateAction(deps({ drafts: [{ purpose: "admissions_updates", status: "waiting", origin: "guardian" }] }), session, PERSON),
    { location: `${page}?guardian_update=kept#guardian` },
  );
  assert.deepEqual(
    await guardianUpdateAction(deps({ drafts: [{ purpose: "admissions_updates", status: "handed_over", origin: "guardian" }] }), session, PERSON),
    { location: `${page}?guardian_update=made#guardian` },
    "a handed-over one does not stop the next update",
  );
  assert.deepEqual(await guardianUpdateAction(deps({ result: "blocked" }), session, PERSON), { location: `${page}?guardian_update=blocked#guardian` });
  assert.deepEqual(await guardianUpdateAction(deps({ result: "throw" }), session, PERSON), { location: `${page}?guardian_update=unavailable#guardian` });
  for (const code of Object.keys(GUARDIAN_UPDATE_NOTICES)) assert.equal(guardianUpdateNotice(code), GUARDIAN_UPDATE_NOTICES[code as keyof typeof GUARDIAN_UPDATE_NOTICES]);
  assert.equal(guardianUpdateNotice("<script>"), null);
  assert.equal(guardianUpdateNotice(undefined), null);
});
