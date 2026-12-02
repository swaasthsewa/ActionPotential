import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalAction, approvalErrorMessage, approvalRow, approvalsPageView, safeHandOverLink, APPROVAL_ERRORS, type ApprovalRecord } from "../../src/views/approvals.ts";
import { toApproval } from "../../src/views/approvals-store.ts";
import { WHATSAPP_REMINDER, type Draft, type DraftService } from "../../src/modules/drafts/index.ts";

const draft = (over: Partial<Draft> = {}): Draft => ({
  id: "d1", workspaceId: "w", personId: "p1", channel: "whatsapp", purpose: "follow_up", body: "Hi Asha\n\n---\nTo stop further messages, open your receipt and withdraw: https://x/r",
  subject: null, evidenceRefs: ["You asked for a quote on 3 Mar"], status: "waiting", blockedReason: null, approvedBy: null, handedOverAt: null, createdAt: "2026-03-01T00:00:00Z", simulated: false, ...over,
});
const rec = (over: Partial<Draft> = {}, r: Partial<ApprovalRecord> = {}): ApprovalRecord => ({ draft: draft(over), personName: "Asha", personStatus: "active", ...r });

test("a waiting Draft shows person, purpose, channel, gate result, evidence, text and the WhatsApp reminder", () => {
  const v = approvalRow(rec());
  assert.equal(v.person, "Asha");
  assert.equal(v.purposeLabel, "Follow-up");
  assert.equal(v.channelLabel, "WhatsApp");
  assert.match(v.gateResult, /^Allowed/);
  assert.equal(v.text, "Hi Asha");
  assert.match(v.footer ?? "", /To stop further messages/);
  assert.deepEqual(v.evidence, ["You asked for a quote on 3 Mar"]);
  assert.equal(v.reminder, WHATSAPP_REMINDER);
  assert.deepEqual([v.canApprove, v.canEdit, v.canSkip, v.handOver], [true, true, true, null]);
});

test("a blocked Draft shows the plain reason and offers only skip", () => {
  const v = approvalRow(rec({ status: "blocked", blockedReason: "Withdrawn on 2 Dec at 14:05 through their receipt link" }));
  assert.equal(v.blockedReason, "Withdrawn on 2 Dec at 14:05 through their receipt link");
  assert.match(v.gateResult, /^Blocked/);
  assert.deepEqual([v.canApprove, v.canEdit, v.canSkip], [false, false, false]);
});

test("an approved email Draft offers Open in email, with no WhatsApp reminder", () => {
  const v = approvalRow(rec({ status: "approved", channel: "email", subject: "Hello" }));
  assert.equal(v.handOver?.label, "Open in email");
  assert.equal(v.reminder, null);
  assert.equal(approvalRow(rec({ status: "approved" })).handOver?.label, "Open in WhatsApp");
  // The note says the App sends nothing itself (AC-R11.3).
  assert.match(v.handOver?.note ?? "", /your own email app.*Nothing is sent by ActionPotential\.$/);
  assert.match(approvalRow(rec({ status: "approved" })).handOver?.note ?? "", /your own WhatsApp/);
});

test("a withdrawn Person's Draft shows no name, text or evidence", () => {
  const v = approvalRow(rec({ status: "blocked", blockedReason: "They withdrew" }, { personStatus: "withdrawn" }));
  assert.equal(v.person, "A person who withdrew");
  assert.equal(v.text, null);
  assert.deepEqual(v.evidence, []);
  assert.equal(v.canEdit, false);
});

test("page states, and closed Drafts are not listed", () => {
  assert.equal(approvalsPageView({ ok: false }).state, "error");
  const empty = approvalsPageView({ ok: true, records: [rec({ status: "skipped" }), rec({ status: "handed_over" })] });
  assert.equal(empty.state, "empty");
  assert.equal(empty.sentence, "No drafts are waiting for you");
  const mixed = approvalsPageView({ ok: true, records: [rec(), rec({ id: "d2", status: "blocked", blockedReason: "x" })] });
  assert.equal(mixed.state, "partial");
  assert.equal(mixed.sentence, "1 draft is waiting for your approval; 1 is blocked");
});

test("the store maps a row, with the subject carried in evidence_refs", () => {
  const a = toApproval({ id: "d", workspace_id: "w", person_id: "p", channel: "email", purpose: "follow_up", body: "b", evidence_refs: '{"refs":["e1"],"subject":"S"}', status: "waiting", blocked_reason: null, approved_by: null, handed_over_at: null, created_at: new Date("2026-03-01T00:00:00Z"), display_name: "Asha", person_status: "active" });
  assert.equal(a.draft.subject, "S");
  assert.deepEqual(a.draft.evidenceRefs, ["e1"]);
  assert.equal(a.personName, "Asha");
});

// ---- actions ----
const calls: string[] = [];
const service = (over: Partial<DraftService> = {}): DraftService => ({
  create: async () => draft(),
  approve: async (id, by) => (calls.push(`approve ${id} ${by}`), { ok: true, draft: draft({ status: "approved" }) }),
  handOver: async () => ({ ok: true, draft: draft(), link: "https://wa.me/919876543210?text=Hi", label: "x", policyReminder: null }),
  edit: async (id, i) => (calls.push(`edit ${id} ${i.body}`), { ok: true, draft: draft() }),
  skip: async (id) => (calls.push(`skip ${id}`), draft({ status: "skipped" })),
  ...over,
});
const deps = (s: DraftService) => ({ service: s, ctx: { workspaceId: "w", clockOffsetDays: 0 }, memberId: "m1" });

test("approve records the signed-in member; a gate refusal goes back with the reason", async () => {
  assert.deepEqual(await approvalAction(deps(service()), { action: "approve", draftId: "d1" }), { location: "/approvals" });
  assert.ok(calls.includes("approve d1 m1"));
  const r = await approvalAction(deps(service({ approve: async () => ({ ok: false, draft: draft(), reason: "consent was withdrawn for this purpose" }) })), { action: "approve", draftId: "d1" });
  assert.equal(r.location, "/approvals?error=refused");
});

test("the flash is looked up by code, so text in the URL is never shown", () => {
  assert.equal(approvalErrorMessage("refused"), APPROVAL_ERRORS.refused);
  assert.equal(approvalErrorMessage("Your session expired, call 555-0100"), null);
  assert.equal(approvalErrorMessage("constructor"), null);
  assert.equal(approvalErrorMessage("toString"), null);
  assert.equal(approvalErrorMessage(undefined), null);
});

test("edit and skip call the service; edit refuses empty text", async () => {
  assert.equal((await approvalAction(deps(service()), { action: "edit", draftId: "d1", body: "  New text " })).location, "/approvals");
  assert.ok(calls.includes("edit d1 New text"));
  assert.equal((await approvalAction(deps(service()), { action: "edit", draftId: "d1", body: "  " })).error, APPROVAL_ERRORS.emptyText);
  await approvalAction(deps(service()), { action: "skip", draftId: "d1" });
  assert.ok(calls.includes("skip d1"));
});

test("hand over redirects only to a WhatsApp or mailto link", async () => {
  assert.equal((await approvalAction(deps(service()), { action: "handover", draftId: "d1" })).location, "https://wa.me/919876543210?text=Hi");
  const bad = await approvalAction(deps(service({ handOver: async () => ({ ok: true, draft: draft(), link: "https://evil.example/x", label: "x", policyReminder: null }) })), { action: "handover", draftId: "d1" });
  assert.equal(bad.error, APPROVAL_ERRORS.noLink);
  assert.equal(safeHandOverLink("javascript:alert(1)"), false);
  assert.equal(safeHandOverLink("mailto:a@b.co?subject=x"), true);
});

test("bad forms and service failures change nothing and say so", async () => {
  assert.equal((await approvalAction(deps(service()), { action: "delete", draftId: "d1" })).error, APPROVAL_ERRORS.badForm);
  assert.equal((await approvalAction(deps(service()), { action: "approve" })).error, APPROVAL_ERRORS.badForm);
  const boom = service({ approve: async () => { throw new Error("db down"); } });
  assert.equal((await approvalAction(deps(boom), { action: "approve", draftId: "d1" })).error, APPROVAL_ERRORS.unavailable);
});
