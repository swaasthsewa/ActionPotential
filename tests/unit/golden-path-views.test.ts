// Golden path words (task 28.1): AC-R46.4 (review items from the demo imports), AC-R46.7 (the Revival sentence, a revival once
// in 90 days, the hand-over labelled Simulated in a Demo_Copy), AC-R10.5, AC-R13.1, AC-R7.1, AC-R7.2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeed } from "../../seed/index.ts";
import { quietFor, revivalRows, revivalSummary, reviveAction, type ReviveDeps } from "../../src/views/revival.ts";
import { approvalRow, approvalsPageView, type ApprovalRecord } from "../../src/views/approvals.ts";
import { duplicateRow } from "../../src/views/review.ts";
import { simulateExtract } from "../../src/platform/simulators/extract-rules.ts";
import { chatWindows } from "../../src/modules/imports/index.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { OWNER } from "../../seed/whatsapp.ts";
import type { Opportunity, RevivalRequest } from "../../src/modules/revival/index.ts";
import type { Draft } from "../../src/modules/drafts/index.ts";

const AT = new Date("2026-12-01T09:00:00.000Z");

test("the Revival list says the seed's sentence for the stalled deal (AC-R46.7)", () => {
  const d = buildSeed(AT).stalledDeal;
  const opp: Opportunity = {
    id: "o1",
    personId: "p1",
    status: "open",
    stage: d.stage,
    lastInteractionAt: d.lastInteractionAt,
    lastMessageFrom: "them",
    lastMessageClearNo: false,
    messageCount: d.messageCount,
    meetingCount: d.meetingCount,
    valueQuoted: d.valueQuoted,
    recent: [],
  };
  const rows = revivalRows({ opportunities: [opp], stallReasons: { o1: d.stallReason }, names: { p1: d.person }, ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 } }, () => AT);
  assert.equal(rows[0]!.summary, d.summary);
  assert.equal(rows[0]!.summary, "Went quiet after the price, 4 months ago, score 82.");
  // The four older mails of the sample mailbox join this person: the depth factor is already at its cap, so the score holds.
  const after = revivalRows({ opportunities: [{ ...opp, messageCount: opp.messageCount + 4 }], stallReasons: { o1: d.stallReason }, names: {}, ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 } }, () => AT);
  assert.equal(after[0]!.score, 82);
  assert.equal(quietFor(3), "3 days ago");
  assert.equal(quietFor(1), "1 day ago");
  assert.equal(quietFor(60), "2 months ago");
  assert.equal(quietFor(400), "1 year ago");
  assert.equal(revivalSummary("waiting_for_budget", 200, 64), "Waiting for budget, 7 months ago, score 64.");
});

test("Revive reads the last revival time, so a second revival within 90 days is refused (AC-R10.5, CR1-R2.4)", async () => {
  const seen: RevivalRequest[] = [];
  const opportunity = { id: "o1", personId: "p1", status: "open", lastMessageClearNo: false, lastInteractionAt: "2026-08-01T00:00:00.000Z" } as Opportunity;
  const deps: ReviveDeps = {
    engine: {
      draftRevival: async (req) => {
        seen.push(req);
        return req.lastRevivedAt ? { ok: false, reason: "They were revived in the last 90 days, so no revival can be drafted" } : { ok: true, draft: {} as Draft };
      },
    },
    loadOpportunity: async () => opportunity,
    stallReason: async () => "went_quiet_after_price",
    lastRevivedAt: async (_ws, personId, since) => (personId === "p1" && since === opportunity.lastInteractionAt ? "2026-11-30T10:00:00.000Z" : null),
    gate: { allow: async () => ({ allowed: true }) },
    personFacts: async () => ({ minor: false, lastInboundClearNo: false }),
    ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 },
    system: () => AT,
  };
  // CR1-R2.4: the preflight cooldown check refuses before the engine is asked, with its own reason.
  const r = await reviveAction(deps, { opportunityId: "o1", channel: "whatsapp", reasonNow: "New term prices." });
  assert.equal(r.location, "/revival?error=cooldown");
  assert.equal(seen.length, 0);
  const first = await reviveAction({ ...deps, lastRevivedAt: async () => null }, { opportunityId: "o1", channel: "whatsapp", reasonNow: "New term prices." });
  assert.equal(first.location, "/approvals");
  assert.equal(seen[0]!.lastRevivedAt, null);
});

test("in a Demo_Copy the hand-over is labelled Simulated; in a real Workspace it is not (AC-R46.7, AC-R13.1)", () => {
  const draft: Draft = {
    id: "d1",
    workspaceId: "w",
    personId: "p1",
    channel: "whatsapp",
    purpose: "follow_up",
    body: "Hello",
    subject: null,
    evidenceRefs: [],
    status: "approved",
    blockedReason: null,
    approvedBy: "m1",
    handedOverAt: null,
    createdAt: AT.toISOString(),
    simulated: false,
  };
  const rec: ApprovalRecord = { draft, personName: "Kabir Mehta", personStatus: "active" };
  assert.equal(approvalRow(rec, true).handOver?.simulated, true);
  assert.equal(approvalRow(rec).handOver?.simulated, false);
  const view = approvalsPageView({ ok: true, records: [rec], sandbox: true });
  assert.deepEqual(view.rows.map((r) => [r.handOver?.label, r.handOver?.simulated]), [["Open in WhatsApp", true]]);
  assert.equal(approvalRow({ ...rec, draft: { ...draft, status: "waiting" } }, true).handOver, null);
});

test("the sample chat gives exactly one low-confidence detail to review, quoting its message (AC-R46.4, AC-R7.1)", () => {
  const seed = buildSeed(AT);
  const windows = chatWindows(parse(seed.chat.text), OWNER);
  const data = windows.map((w, i) => `[source s${i}]\n${w.text}`).join("\n");
  const low = simulateExtract(data).facts.filter((f) => f.confidence === "low");
  assert.equal(low.length, 1);
  assert.equal(low[0]!.kind, "objection");
  assert.match(low[0]!.quote, /Budget abhi pakka nahi hai/);
  // The People count of the import stays at four (AC-R46.2): the low detail is not a person.
  const people = new Set(simulateExtract(data).facts.filter((f) => f.kind === "person").map((f) => f.value));
  assert.deepEqual([...people].sort(), ["Meera Kapoor", "Priya Nair", "Rajiv Menon", "Sunita Verma"]);
});

test("a same-name proposal says why it was not merged and shows where the mention came from (AC-R7.2)", () => {
  const row = duplicateRow({
    proposalId: "prop_same_name_sunita verma_p_m5_p_w1~sunita verma",
    rule: "same_name",
    value: "sunita verma",
    people: [
      { id: "p_m5", name: "Sunita Verma", organisation: null, emails: ["sunita@verma-schools.example.com"], phones: [], facts: [], sourceItemIds: ["m5"] },
      { id: "p_w1~sunita verma", name: "Sunita Verma", organisation: "Verma Schools", emails: [], phones: [], facts: [{ kind: "mentioned_in", value: "Meri colleague Sunita Verma ko bhi catalogue bhej dijiye" }], sourceItemIds: ["w1~sunita verma"], mentionOnly: true },
    ],
  });
  assert.equal(row.detail, "Same name, but no shared email address or phone number, so they were not merged.");
  assert.equal(row.evidence, "Both are called Sunita Verma");
  assert.deepEqual(row.people[1].lines, ["Verma Schools", "Named in a message: Meri colleague Sunita Verma ko bhi catalogue bhej dijiye"]);
});
