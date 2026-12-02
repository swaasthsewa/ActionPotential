// CR1-R38.2, AC-R10.6b (CR-01 task 29.1): the Approval desk's live number check and the server's own re-check. The check runs
// the draft guard's numbersNotInSources against the sources stored with the draft (framing `context:` items never count); the
// route answers { ok, missing, matched, message }; the DraftService refuses an ungrounded Approve and Save, so a browser
// without script cannot approve a number no source holds; the desk draws Approve disabled with the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { UNGROUNDED_REASON, checkNumbers, editableText, textAfterEdit, type Draft } from "../../src/modules/drafts/index.ts";
import { CHECK_DEBOUNCE_MS, CHECK_LIMIT_PER_MINUTE, MAX_CHECK_CHARS, draftCheckAction, numberCheckMessage, numberCheckView, parseCheckRequest } from "../../src/views/draft-number-check.ts";
import { APPROVAL_ERRORS, MAX_BODY_CHARS, approvalAction, approvalErrorMessage, approvalRow } from "../../src/views/approvals.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, PERSON, STAFF } from "./consent-fakes.ts";

const ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const SOURCES = [{ id: "fact:quote:i3", text: "Quoted Rs 2,00,000 for the full order" }];
const FOOTER = "\n\n---\nTo stop further messages, open your receipt and withdraw: https://app.example/c/r/tok123";
const draft = (over: Partial<Draft> = {}): Draft => ({
  id: ID, workspaceId: "w", personId: PERSON, channel: "whatsapp", purpose: "follow_up",
  body: `Hello, following the ₹2,00,000 quote.${FOOTER}`, subject: null, evidenceRefs: ["fact:quote:i3"], status: "waiting",
  blockedReason: null, approvedBy: null, handedOverAt: null, createdAt: "2026-12-01T06:30:00.000Z", simulated: true, sources: SOURCES, ...over,
});

test("the check lists grounded and ungrounded numbers once each, and the footer's digits are never checked", () => {
  assert.deepEqual(checkNumbers("Following the ₹2,00,000 quote, 99999 units, 99999 again.", SOURCES), { ok: false, matched: ["2,00,000"], missing: ["99999"] });
  assert.deepEqual(checkNumbers("No numbers.", SOURCES), { ok: true, matched: [], missing: [] });
  assert.deepEqual(checkNumbers("Call on 3 May.", undefined), { ok: false, matched: [], missing: ["3"] }, "no stored sources ground nothing");
  assert.deepEqual(checkNumbers("Call on 3 May.", [{ id: "context:now", text: "3 May" }]), { ok: false, matched: [], missing: ["3"] }, "user text never grounds a number");
  assert.equal(editableText(draft().body), "Hello, following the ₹2,00,000 quote.");
  assert.equal(textAfterEdit(draft(), `New text 2,00,000.${FOOTER}`), "New text 2,00,000.");
});

test("the words: leaf when every number is in a source, coral with the list when one is not", () => {
  assert.deepEqual(numberCheckMessage({ ok: true, matched: ["2,00,000"], missing: [] }), { tone: "leaf", message: "Every number matches a source quote (2,00,000)." });
  assert.deepEqual(numberCheckMessage({ ok: false, matched: ["2,00,000"], missing: ["99999", "12"] }), {
    tone: "coral",
    message: "Blocked: these numbers are not in any source: 99999, 12. Remove them or confirm them from a source.",
  });
  assert.equal(numberCheckMessage({ ok: true, matched: [], missing: [] }).tone, "leaf");
  assert.equal(numberCheckView(draft(), "It is 99999 now.").message, "Blocked: these numbers are not in any source: 99999. Remove them or confirm them from a source.");
});

test("the request shape is checked: a uuid draft id and a body within the desk's limit", () => {
  assert.deepEqual(parseCheckRequest({ draftId: ID, body: "Hello" }), { draftId: ID, body: "Hello" });
  for (const bad of [null, [], "x", { draftId: "1; drop", body: "x" }, { draftId: ID }, { draftId: ID, body: 5 }, { draftId: ID, body: "x".repeat(MAX_CHECK_CHARS + 1) }]) {
    assert.equal(parseCheckRequest(bad), null, JSON.stringify(bad)?.slice(0, 40));
  }
  assert.equal(MAX_CHECK_CHARS, MAX_BODY_CHARS);
  assert.equal(CHECK_DEBOUNCE_MS, 400);
  assert.equal(CHECK_LIMIT_PER_MINUTE, 60);
});

test("the route's action reads one draft of the session's workspace and answers ok, missing, matched and the words", async () => {
  const asked: [string, string][] = [];
  const deps = { workspaceId: "w", loadDraft: async (ws: string, id: string) => (asked.push([ws, id]), id === ID ? draft() : null) };
  assert.deepEqual(await draftCheckAction(deps, { draftId: ID, body: "Hello, it is 99999 and 2,00,000." }), {
    status: 200,
    body: { ok: false, missing: ["99999"], matched: ["2,00,000"], message: "Blocked: these numbers are not in any source: 99999. Remove them or confirm them from a source." },
  });
  assert.deepEqual(asked, [["w", ID]]);
  assert.equal((await draftCheckAction(deps, { draftId: ID, body: "Following the ₹2,00,000 quote." })).body.ok, true);
  assert.equal((await draftCheckAction(deps, { draftId: "0190a1b2-c3d4-7e5f-8a9b-000000000000", body: "x" })).status, 404);
  assert.equal((await draftCheckAction(deps, { body: "x" })).status, 400);
});

async function service() {
  const b = buildDrafts();
  await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { email: "asha@example.com" }, ticks: [{ purpose: "follow_up", channel: "whatsapp" }] }, CTX);
  return b;
}

test("create stores the evidence sources without the framing ones", async () => {
  const b = await service();
  const d = await b.drafts.create({ personId: PERSON, purpose: "follow_up", channel: "whatsapp", body: "Following the ₹2,00,000 quote.", sources: [...SOURCES, { id: "context:now", text: "99999" }, { id: "style:user", text: "short" }] }, CTX);
  assert.deepEqual(d.sources, SOURCES);
  const plain = await b.drafts.create({ personId: PERSON, purpose: "follow_up", channel: "whatsapp", body: "Hello" }, CTX);
  assert.equal(plain.sources, undefined);
});

test("the server re-check: Save refuses an ungrounded number and keeps the draft; Approve refuses an ungrounded stored text", async () => {
  const b = await service();
  const d = await b.drafts.create({ personId: PERSON, purpose: "follow_up", channel: "whatsapp", body: "Following the ₹2,00,000 quote.", sources: SOURCES }, CTX);
  const refused = await b.drafts.edit(d.id, { body: "Following the ₹2,00,000 quote. Only 99999 left." }, CTX);
  assert.ok(!refused.ok && refused.reason === UNGROUNDED_REASON);
  assert.equal((await b.draftStore.get(CTX.workspaceId, d.id))?.body, d.body, "nothing was saved");
  const saved = await b.drafts.edit(d.id, { body: "Still ₹2,00,000 for the full order." }, CTX);
  assert.ok(saved.ok);
  assert.ok((await b.drafts.approve(d.id, STAFF, CTX)).ok);

  // A stored text that is not grounded (for example written before this rule, or by MCP) cannot be approved.
  const legacy = await b.drafts.create({ personId: PERSON, purpose: "follow_up", channel: "whatsapp", body: "Our price is 4500." }, CTX);
  const r = await b.drafts.approve(legacy.id, STAFF, CTX);
  assert.ok(!r.ok && r.reason === UNGROUNDED_REASON);
  assert.equal((await b.draftStore.get(CTX.workspaceId, legacy.id))?.status, "waiting", "it stays waiting, so removing the number is enough");
  const fixed = await b.drafts.edit(legacy.id, { body: "Shall I send our price list?" }, CTX);
  assert.ok(fixed.ok);
  assert.ok((await b.drafts.approve(legacy.id, STAFF, CTX)).ok);
});

test("the desk maps the refusal to fixed words, and draws Approve blocked with the reason", async () => {
  const refuse = { ok: false as const, draft: draft(), reason: UNGROUNDED_REASON };
  const svc = { approve: async () => refuse, edit: async () => refuse } as unknown as Parameters<typeof approvalAction>[0]["service"];
  const deps = { service: svc, ctx: { workspaceId: "w", clockOffsetDays: 0 }, memberId: "m1" };
  assert.deepEqual(await approvalAction(deps, { action: "approve", draftId: ID }), { location: "/approvals?error=ungrounded", error: APPROVAL_ERRORS.ungrounded });
  assert.equal((await approvalAction(deps, { action: "edit", draftId: ID, body: "It is 99999." })).location, "/approvals?error=ungrounded");
  assert.equal(approvalErrorMessage("ungrounded"), APPROVAL_ERRORS.ungrounded);
  const other = { approve: async () => ({ ...refuse, reason: "consent could not be checked" }) } as unknown as Parameters<typeof approvalAction>[0]["service"];
  assert.equal((await approvalAction({ ...deps, service: other }, { action: "approve", draftId: ID })).location, "/approvals?error=refused");

  const ok = approvalRow({ draft: draft(), personName: "Kabir Mehta", personStatus: "active" });
  assert.deepEqual([ok.numbers?.ok, ok.numbers?.message], [true, "Every number matches a source quote (2,00,000)."]);
  const bad = approvalRow({ draft: draft({ body: `It is 99999.${FOOTER}` }), personName: "Kabir Mehta", personStatus: "active" });
  assert.equal(bad.numbers?.ok, false);
  assert.equal(bad.numbers?.tone, "coral");
  assert.equal(approvalRow({ draft: draft({ status: "blocked" }), personName: "K", personStatus: "active" }).numbers, null);
  assert.equal(approvalRow({ draft: draft(), personName: "K", personStatus: "withdrawn" }).numbers, null);
});
