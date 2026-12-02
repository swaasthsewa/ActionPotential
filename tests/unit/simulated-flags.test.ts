// Task 16.3: the `simulated` flag is set from the port that answered, never from AI_MODE, and every view passes it on so the page
// shows the *Simulated* tag (CR1-R14.1, CR1-R14.2, AC-R34.15, AC-R13.1). The Postgres side is in simulated-flags-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateway, runWithOrigin, type Gateway } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import type { AiTextPort } from "../../src/platform/ports/index.ts";
import { createInMemoryFactStore, createInMemoryReviewQueue, createPipeline, type PipelineDeps } from "../../src/modules/extract/pipeline/index.ts";
import { createRevivalEngine, stallReason, type Opportunity, type RevivalRequest } from "../../src/modules/revival/index.ts";
import { processCapture, simulatedCardRegions, type FollowUpInput, type ProcessDeps } from "../../src/modules/capture/index.ts";
import { nextAction, type NextActionFacts } from "../../src/modules/next-action/index.ts";
import { approvalRow, type ApprovalRecord } from "../../src/views/approvals.ts";
import { toApproval } from "../../src/views/approvals-store.ts";
import { importResultView } from "../../src/views/import-result.ts";
import { reviewRow, type ReviewRecord } from "../../src/views/review.ts";
import { toReviewRecord } from "../../src/views/review-store.ts";
import { revivalRows, type RevivalData } from "../../src/views/revival.ts";
import { personCard, type PersonRecord } from "../../src/views/people.ts";
import { personFacts, type PersonRaw } from "../../src/views/today.ts";
import { promiseLines } from "../../src/modules/imports/conversation.ts";
import { simulatedLabel } from "../../components/shell-model.ts";
import type { Draft } from "../../src/modules/drafts/index.ts";
import { buildDrafts } from "./drafts-fakes.ts";
import { CTX, PERSON } from "./consent-fakes.ts";

const WS_CTX = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

/** A port that is not a Simulator: answers like a live model, with a fixed output per purpose. */
const livePort = (outputs: Record<string, unknown>): AiTextPort => ({
  kind: "live",
  generate: async (req) => ({ output: outputs[req.purpose] ?? { facts: [] }, tokens: 10 }),
});

async function gatewayOn(text: AiTextPort, purposes: string[]): Promise<Gateway> {
  const loaded = Object.fromEntries(await Promise.all(purposes.map(async (p) => [p, await loadPurpose("prompts", p)] as const)));
  return createGateway({ text, purposes: loaded, budget: { reserve: async () => true, adjust: async () => undefined }, dailyTokenBudget: 1_000_000, record: async () => {}, clockMs: () => 0 });
}

const SRC = { id: "s1", text: "Asha from Example School: we need 200 notebooks before the term starts." };
const NEED = { kind: "need", value: "200 notebooks", quote: "we need 200 notebooks", sourceId: "s1", confidence: "high" };

test("the Gateway reports the port that answered: a Simulator is simulated, a live port is not", async () => {
  const sim = await gatewayOn(new SimulatorText({ chat_extract: { facts: [NEED] } }), ["chat_extract"]);
  const live = await gatewayOn(livePort({ chat_extract: { facts: [NEED] } }), ["chat_extract"]);
  const a = await runWithOrigin<{ facts: unknown[] }>(sim, "chat_extract", { sources: [SRC] }, WS_CTX);
  const b = await runWithOrigin<{ facts: unknown[] }>(live, "chat_extract", { sources: [SRC] }, WS_CTX);
  assert.equal(a.simulated, true);
  assert.equal(b.simulated, false);
  assert.deepEqual(a.output, b.output, "the flag does not change the checked output");
  assert.deepEqual(await sim.run("chat_extract", { sources: [SRC] }, WS_CTX), a.output);
});

test("a late-bound port counts as the one that answered the call", async () => {
  let current: AiTextPort = new SimulatorText({ chat_extract: { facts: [NEED] } });
  const proxy: AiTextPort = {
    get kind() {
      return current.kind;
    },
    generate: (req) => current.generate(req),
  };
  const g = await gatewayOn(proxy, ["chat_extract"]);
  assert.equal((await runWithOrigin(g, "chat_extract", { sources: [SRC] }, WS_CTX)).simulated, true);
  current = livePort({ chat_extract: { facts: [NEED] } });
  assert.equal((await runWithOrigin(g, "chat_extract", { sources: [SRC] }, WS_CTX)).simulated, false);
});

test("a gateway without runTagged is a test double and reads as not simulated", async () => {
  const fake: Pick<Gateway, "run"> = { run: (async () => ({ ok: 1 })) as Gateway["run"] };
  assert.deepEqual(await runWithOrigin(fake, "any", { sources: [] }, WS_CTX), { output: { ok: 1 }, simulated: false, purpose: "any", model: null });
});

// CR1-R35.3: the result names the purpose that ran and the model the port reported, for facts.ai_purpose and ai_model.
test("the Gateway reports the purpose and the model of the port that answered", async () => {
  const sim = await gatewayOn(new SimulatorText({ chat_extract: { facts: [NEED] } }), ["chat_extract"]);
  const named: AiTextPort = { kind: "live", model: "example.model-v1", generate: livePort({ chat_extract: { facts: [NEED] } }).generate };
  const live = await gatewayOn(named, ["chat_extract"]);
  const unnamed = await gatewayOn(livePort({ chat_extract: { facts: [NEED] } }), ["chat_extract"]);
  const a = await runWithOrigin(sim, "chat_extract", { sources: [SRC] }, WS_CTX);
  const b = await runWithOrigin(live, "chat_extract", { sources: [SRC] }, WS_CTX);
  const c = await runWithOrigin(unnamed, "chat_extract", { sources: [SRC] }, WS_CTX);
  assert.deepEqual([a.purpose, a.model], ["chat_extract", "simulator"]);
  assert.deepEqual([b.purpose, b.model], ["chat_extract", "example.model-v1"]);
  assert.deepEqual([c.purpose, c.model], ["chat_extract", null]);
});

function pipelineWith(gateway: Gateway) {
  const facts = createInMemoryFactStore();
  const deps = {
    gateway,
    sources: { load: async () => ({ purpose: "chat_extract", sources: [SRC] }) },
    facts,
    review: createInMemoryReviewQueue(),
    // A fact read by a fixed rule (like a mail header) is never Simulator output.
    sourceFacts: () => [{ kind: "organisation", value: "Example School", quote: "Example School", confidence: "high" as const }],
  } as unknown as PipelineDeps;
  return { pipeline: createPipeline(deps), facts };
}

test("extracted facts carry the port's flag; facts read by fixed rules never do", async () => {
  const sim = pipelineWith(await gatewayOn(new SimulatorText({ chat_extract: { facts: [NEED] } }), ["chat_extract"]));
  await sim.pipeline.extract("imp-1", WS_CTX);
  const byKind = (all: { kind: string; simulated: boolean }[]) => Object.fromEntries(all.map((f) => [f.kind, f.simulated]));
  assert.deepEqual(byKind(sim.facts.all()), { need: true, organisation: false });

  const live = pipelineWith(await gatewayOn(livePort({ chat_extract: { facts: [NEED] } }), ["chat_extract"]));
  await live.pipeline.extract("imp-1", WS_CTX);
  assert.deepEqual(byKind(live.facts.all()), { need: false, organisation: false });
});

test("extracted facts name the purpose and model that wrote them; facts read by fixed rules name none (CR1-R35.3)", async () => {
  const named: AiTextPort = { kind: "live", model: "example.model-v1", generate: livePort({ chat_extract: { facts: [NEED] } }).generate };
  const p = pipelineWith(await gatewayOn(named, ["chat_extract"]));
  await p.pipeline.extract("imp-1", WS_CTX);
  const byKind = Object.fromEntries(p.facts.all().map((f) => [f.kind, [f.aiPurpose, f.aiModel]]));
  assert.deepEqual(byKind, { need: ["chat_extract", "example.model-v1"], organisation: [null, null] });
});

const opp = (recent: { id: string; text: string }[]): Opportunity =>
  ({ id: "o1", personId: PERSON, stage: "negotiating", lastInteractionAt: "2026-08-03T00:00:00.000Z", lastMessageFrom: "them", messageCount: 10, meetingCount: 3, valueQuoted: 400000, recent }) as unknown as Opportunity;
const PRICE_TALK = [{ id: "i1", text: "Sent the price list for the new term" }];

test("a stall reason a Simulator read is simulated; a live reading and the unclear fallback are not", async () => {
  const sim = await stallReason(await gatewayOn(new SimulatorText(), ["stall_reason"]), opp(PRICE_TALK), WS_CTX);
  assert.deepEqual([sim.reason, sim.simulated], ["went_quiet_after_price", true]);
  const liveOut = { reason: "went_quiet_after_price", quote: "Sent the price list", sourceId: "i1", confidence: "medium" };
  const live = await stallReason(await gatewayOn(livePort({ stall_reason: liveOut }), ["stall_reason"]), opp(PRICE_TALK), WS_CTX);
  assert.deepEqual([live.reason, live.simulated], ["went_quiet_after_price", false]);
  const unclear = await stallReason(await gatewayOn(new SimulatorText(), ["stall_reason"]), opp([{ id: "i1", text: "Asked about delivery" }]), WS_CTX);
  assert.deepEqual([unclear.reason, unclear.simulated], ["unclear", false]);
});

const revivalReq = (): RevivalRequest => ({
  opportunity: opp(PRICE_TALK), stallReason: "went_quiet_after_price", channel: "whatsapp", reasonNow: "A new batch arrives next week",
  facts: [{ id: "fact:1", text: "Asked for 200 notebooks." }], threadId: null, saidNo: false, isMinor: false, lastRevivedAt: null,
});

test("a revival draft is simulated when a Simulator wrote it and not when a live port did", async () => {
  for (const [port, want] of [[new SimulatorText(), true], [livePort({ revival_draft: { body: "Hello, a new batch arrives next week. Would a short call suit you?", evidence_refs: ["fact:1"] } }), false]] as const) {
    const b = buildDrafts();
    await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { phone: "+919876543210" }, ticks: [{ purpose: "follow_up", channel: "whatsapp" }] }, CTX);
    const engine = createRevivalEngine({ gateway: await gatewayOn(port, ["revival_draft"]), gate: b.gate, drafts: b.drafts, people: b.people, system: b.system });
    const r = await engine.draftRevival(revivalReq(), CTX);
    assert.ok(r.ok, r.ok ? "" : r.reason);
    assert.equal(r.ok && r.draft.simulated, want);
    assert.equal([...b.draftRows.values()][0]?.simulated, want, "the stored draft keeps the flag");
  }
});

test("a draft made without a flag (typed by a person) is not simulated", async () => {
  const b = buildDrafts();
  await b.recorder.recordSelfQr({ personId: PERSON, noticeVersion: "v1", personal: { phone: "+919876543210" }, ticks: [{ purpose: "follow_up", channel: "whatsapp" }] }, CTX);
  const d = await b.drafts.create({ personId: PERSON, purpose: "follow_up", channel: "whatsapp", body: "Hello" }, CTX);
  assert.equal(d.simulated, false);
});

test("a capture's follow-up is told whether the Vision Simulator read the card", async () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const regions = simulatedCardRegions(PNG);
  for (const vision of [true, false]) {
    const seen: FollowUpInput[] = [];
    let status = "synced";
    const deps: ProcessDeps = {
      gateway: await gatewayOn(new SimulatorText(), ["card_extract"]),
      load: async () => ({ id: "c1", workspaceId: WS_CTX.workspaceId, agreement: "card_given", capturedBy: "member-1", capturedAt: "2026-03-01T10:00:00Z", image: PNG, status, noticeVersion: "v1", eventName: "Delhi Stationery Expo" }),
      readCard: async () => ({ ok: true, regions, simulated: vision, unreadable: false }),
      followUp: async (_ws, f) => (seen.push(f), "Follow-up drafted: waiting on the Approval desk."),
      ensurePerson: async () => "person-1",
      recordBasis: async () => undefined,
      finish: async (_ws, _id, r) => void (status = r.status),
    };
    assert.equal(await processCapture(deps, WS_CTX.workspaceId, "c1", WS_CTX), "done");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].simulated, vision);
  }
});

test("promise lines inherit the flag of their promise fact (promise_due rows: simulated-flags-pg.test.ts)", () => {
  const items = [{ id: "s1", kind: "chat_window", occurredAt: "2026-03-01T10:00:00Z", text: "[01/03/2026, 10:00] You: I will send the quote by Friday" }];
  const lines = promiseLines(
    [
      { id: "f1", sourceId: "s1", value: "send the quote by Friday", quote: "I will send the quote by Friday", simulated: true },
      { id: "f2", sourceId: "s1", value: "call on Monday", quote: "I will send the quote by Friday" },
    ],
    items as never,
  );
  assert.deepEqual(lines.map((l) => l.simulated), [true, false]);
});

test("the next action says when its reason rests on a Simulator value", () => {
  const AT = new Date("2026-03-10T12:00:00Z");
  const f = (over: Partial<NextActionFacts>): NextActionFacts => ({
    status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: false, promiseDueDates: [], hotEventTimes: [], opportunity: null,
    saidNo: false, isMinor: false, lastRevivedAt: null, ...over,
  });
  assert.equal(nextAction(f({ promiseDueDates: ["2026-03-01"], promisesSimulated: true }), AT).simulated, true);
  assert.equal(nextAction(f({ promiseDueDates: ["2026-03-01"] }), AT).simulated, false);
  const stalled = { stalled: true, revivalScore: 80, stallReason: "went_quiet_after_price" };
  assert.equal(nextAction(f({ opportunity: { ...stalled, stallReasonSimulated: true } }), AT).simulated, true);
  assert.equal(nextAction(f({ opportunity: stalled }), AT).simulated, false);
  // A reason that rests on nothing a Simulator made is never labelled, whatever else is simulated.
  assert.equal(nextAction(f({ awaitingMyReply: true, promisesSimulated: true }), AT).simulated, false);
  assert.equal(nextAction(f({ hasFollowUpBasis: false, promisesSimulated: true }), AT).simulated, false);
});

const draft = (over: Partial<Draft> = {}): Draft => ({
  id: "d1", workspaceId: "w", personId: "p1", channel: "email", purpose: "follow_up", body: "Hello\n\n---\nfooter", subject: "Hi", evidenceRefs: [],
  status: "waiting", blockedReason: null, approvedBy: null, handedOverAt: null, createdAt: "2026-03-01T00:00:00Z", simulated: false, ...over,
});
const approval = (over: Partial<Draft> = {}, r: Partial<ApprovalRecord> = {}): ApprovalRecord => ({ draft: draft(over), personName: "Asha", personStatus: "active", ...r });

test("Approvals passes the draft's flag, and hides it with the text of a person who withdrew", () => {
  assert.equal(approvalRow(approval({ simulated: true })).simulated, true);
  assert.equal(approvalRow(approval()).simulated, false);
  assert.equal(approvalRow(approval({ simulated: true }), true).simulated, true);
  assert.equal(approvalRow(approval({ simulated: true }, { personStatus: "withdrawn" })).simulated, false);
  assert.equal(toApproval({ id: "d1", workspace_id: "w", person_id: "p1", channel: "email", purpose: "follow_up", body: "x", evidence_refs: "[]", status: "waiting", created_at: "2026-03-01T00:00:00Z", simulated: true }).draft.simulated, true);
  assert.equal(toApproval({ id: "d1", workspace_id: "w", person_id: "p1", channel: "email", purpose: "follow_up", body: "x", evidence_refs: "[]", status: "waiting", created_at: "2026-03-01T00:00:00Z" }).draft.simulated, false);
});

test("the Import result passes the flag per fact value and per promise", () => {
  const v = importResultView(
    "whatsapp",
    "done",
    {},
    [
      { kind: "price", value: "Rs 500", quote: "Rs 500", confidence: "high", simulated: true },
      { kind: "price", value: "rs 500", quote: "rs 500 for pens", confidence: "medium" },
      { kind: "need", value: "Pens", quote: "pens", confidence: "high", simulated: false },
    ],
    { lines: [{ what: "send the quote", who: "You", saidOn: "2026-03-01", due: "2026-03-05", quote: "I will send the quote", simulated: true }], today: "2026-03-10" },
  );
  const byLabel = Object.fromEntries(v.groups.map((g) => [g.label, g.facts.map((f) => f.simulated)]));
  assert.deepEqual(byLabel, { "Prices quoted": [true], Needs: [false] }, "a merged value is simulated when any fact in it is");
  assert.deepEqual(v.promises.map((p) => p.simulated), [true]);
});

test("Review passes the fact's flag from the store row", () => {
  const rec = (simulated?: boolean): ReviewRecord => ({ id: "r1", importId: "imp", importSource: "whatsapp", reason: "low_confidence", detail: "d", fact: { kind: "phone", value: "1", quote: "1", confidence: "low", status: "proposed", simulated } });
  assert.equal(reviewRow(rec(true)).fact?.simulated, true);
  assert.equal(reviewRow(rec()).fact?.simulated, false);
  const row = { id: "r", import_ref: "imp", reason: "low_confidence", detail: "d", import_source: "mbox", fact_kind: "email", fact_value: "a@example.com", fact_quote: "q", fact_confidence: "low", fact_status: "proposed" };
  assert.equal(toReviewRecord({ ...row, fact_simulated: true }).fact?.simulated, true);
  assert.equal(toReviewRecord(row).fact?.simulated, false);
});

test("Revival passes the stall reason's flag", () => {
  const AT = new Date("2026-03-10T12:00:00Z");
  const o = (id: string): Opportunity => ({
    id, personId: `p-${id}`, status: "open", stage: "quoted", lastInteractionAt: new Date(AT.getTime() - 100 * 86_400_000).toISOString(), lastMessageFrom: "them",
    lastMessageClearNo: false, messageCount: 10, meetingCount: 1, valueQuoted: 50000, recent: [{ id: "i1", text: "Asked for the price" }],
  }) as Opportunity;
  const d: RevivalData = {
    opportunities: [o("a"), o("b")], stallReasons: { a: "went_quiet_after_price", b: "went_quiet_after_price" }, stallSimulated: new Set(["a"]), names: {},
    ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 },
  };
  const rows = revivalRows(d, () => AT);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.opportunityId, r.simulated])), { a: true, b: false });
});

test("People: the flags reach the card's next action through the Today facts", () => {
  const AT = new Date("2026-03-10T12:00:00Z");
  const raw = (id: string, over: Partial<PersonRaw> = {}): PersonRaw => ({
    personId: id, status: "active", minor: false, withdrawnAt: null, hasFollowUpBasis: true, lastDirection: "outbound", promiseDueDates: ["2026-03-01T00:00:00Z"], hotEventTimes: [], lastDraftAt: null, ...over,
  });
  const facts = personFacts([raw("p1", { promisesSimulated: true }), raw("p2")], { opportunities: [], stallReasons: {}, ctx: { workspaceId: "w", clockOffsetDays: 0, stallWindowDays: 45 } }, () => AT);
  const card = (i: number) =>
    personCard({ personId: facts[i].personId, name: "Asha", organisation: null, status: "active", stage: null, lastInteractionAt: null, facts: facts[i].facts } satisfies PersonRecord, AT);
  assert.equal(card(0).nextAction.simulated, true);
  assert.equal(card(1).nextAction.simulated, false);
});

test("the Simulated tag is the pill-styled sim-tag with the word Simulated and its title", () => {
  assert.deepEqual(simulatedLabel(), { label: "Simulated", description: "This is sample content, not real data.", className: "sim-tag", icon: "simulated" });
});
