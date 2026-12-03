// /people, /people/<id> and the people pipeline view-models (task 23.3); CR2-R10.1 (W1-C1, one stage vocabulary).
import { test } from "node:test";
import assert from "node:assert/strict";
import { peoplePageView, personCard, personDetailView, pipelinePageView, timelineItem, type PersonRecord, type TimelineRecord } from "../../src/views/people.ts";
import type { NextActionFacts } from "../../src/modules/next-action/index.ts";
import { STAGE_LABELS as BOARD_STAGE_LABELS } from "../../src/modules/pipeline/board.ts";

const AT = new Date("2026-03-10T12:00:00Z");
const system = () => AT;
const ctx = { workspaceId: "w", clockOffsetDays: 0 };
const ID1 = "0190a000-0000-7000-8000-000000000001";
const ID2 = "0190a000-0000-7000-8000-000000000002";
const facts = (over: Partial<NextActionFacts> = {}): NextActionFacts => ({
  status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: false, promiseDueDates: [], hotEventTimes: [], opportunity: null, saidNo: false, isMinor: false, lastRevivedAt: null, ...over,
});
const person = (id: string, over: Partial<PersonRecord> = {}): PersonRecord => ({
  personId: id, name: "Priya Nair", organisation: "Nair Foods", status: "active", stage: "quoted", lastInteractionAt: "2026-03-01T09:00:00Z", facts: facts(), ...over,
});

test("a card shows organisation, stage, last contact, next action with reason, and consent", () => {
  const c = personCard(person(ID1, { facts: facts({ awaitingMyReply: true }) }), AT);
  assert.equal(c.name, "Priya Nair");
  assert.equal(c.organisation, "Nair Foods");
  assert.equal(c.stageLabel, "Quoted");
  assert.equal(c.lastInteraction, "2026-03-01");
  assert.deepEqual(c.nextAction, { label: "Follow up", reason: "You owe them a reply", due: "2026-03-10", simulated: false });
  assert.equal(c.consent, "Agreed to follow-ups");
  assert.equal(c.href, `/people/${ID1}`);
});

test("CR2-R10.1: /people names each stage with the board's words, Negotiating as its own label", () => {
  assert.equal(personCard(person(ID1, { stage: "new" }), AT).stageLabel, BOARD_STAGE_LABELS.new);
  assert.equal(personCard(person(ID1, { stage: "contacted" }), AT).stageLabel, "Talked");
  assert.equal(personCard(person(ID1, { stage: "negotiating" }), AT).stageLabel, "Negotiating");
  assert.equal(personCard(person(ID1, { stage: null }), AT).stageLabel, "No open deal");
  for (const s of ["new", "contacted", "quoted", "negotiating"] as const) assert.equal(personCard(person(ID1, { stage: s }), AT).stageLabel, BOARD_STAGE_LABELS[s], s);
});

test("no Basis reads as ask first, and a withdrawn Person shows status only", () => {
  const ask = personCard(person(ID1, { facts: facts({ hasFollowUpBasis: false }) }), AT);
  assert.equal(ask.nextAction.reason, "No basis to contact yet: ask first");
  assert.equal(ask.consent, "No basis to contact yet");
  const w = personCard(person(ID2, { status: "withdrawn", facts: facts({ status: "withdrawn", withdrawnAt: "2026-03-02T00:00:00Z" }) }), AT);
  assert.equal(w.name, "A person who withdrew");
  assert.equal(w.organisation, null);
  assert.equal(w.href, null);
  assert.equal(w.nextAction.reason, "They withdrew on 2026-03-02");
});

test("the pipeline groups people by stage, with a column for no open deal", () => {
  const v = pipelinePageView({ ok: true, ctx, people: [person(ID1), person(ID2, { name: "Ben", stage: null })] }, system);
  assert.equal(v.state, "ready");
  assert.deepEqual(v.columns.map((c) => [c.label, c.cards.length]), [["New or Expo capture", 0], ["Talked", 0], ["Quoted", 1], ["Negotiating", 0], ["No open deal", 1]]);
  assert.equal(v.sentence, "2 people in your pipeline");
  assert.equal(pipelinePageView({ ok: true, ctx, people: [] }).state, "empty");
  assert.equal(pipelinePageView({ ok: false }).state, "error");
});

test("people search finds by name or organisation and shows a withdrawn match as status only", async () => {
  const people = [person(ID1), person(ID2, { name: "Priya Rao", status: "withdrawn", facts: facts({ status: "withdrawn" }) })];
  const v = await peoplePageView({ ok: true, ctx, people }, "priya", system);
  assert.equal(v.cards.length, 1);
  assert.deepEqual(v.statusOnly, ["A person who withdrew"]);
  assert.ok(!JSON.stringify(v).includes("Rao"));
  assert.equal(v.sentence, "2 matches");
  assert.equal((await peoplePageView({ ok: true, ctx, people }, "nair foods", system)).cards.length, 1);
  const none = await peoplePageView({ ok: true, ctx, people }, "zzz", system);
  assert.equal(none.state, "empty");
  assert.equal((await peoplePageView({ ok: true, ctx, people }, "", system)).cards.length, 2);
  assert.equal((await peoplePageView({ ok: false }, "")).state, "error");
});

const tl = (id: string, at: string, over: Partial<TimelineRecord> = {}): TimelineRecord => ({
  id, occurredAt: at, channel: "whatsapp", direction: "inbound", summary: "Asked for the price", sourceKind: "whatsapp_message", sourceAuthor: "Priya", quote: "What is the price?", ...over,
});

test("the Timeline is newest first, spans sources, and each item carries its Evidence", () => {
  const v = personDetailView({ ok: true, ctx, person: person(ID1), timeline: [tl("a", "2026-01-01T00:00:00Z", { channel: "card", sourceKind: "card", direction: "outbound", sourceAuthor: null }), tl("b", "2026-02-01T00:00:00Z"), tl("c", "2026-01-15T00:00:00Z", { channel: "email", sourceKind: "mbox", sourceAuthor: null })] }, system);
  assert.equal(v.state, "ready");
  assert.deepEqual(v.timeline.map((t) => t.id), ["b", "c", "a"]);
  assert.deepEqual(v.timeline[0].evidence, { source: "WhatsApp chat, Priya", quote: "What is the price?" });
  assert.equal(v.timeline[0].title, "WhatsApp, from them");
  assert.equal(v.timeline[1].evidence?.source, "Mail thread");
  assert.equal(v.sentence, "3 items across your sources");
});

test("imported mail threads and chat windows are named by their source (the kinds the importers store)", () => {
  assert.equal(timelineItem(tl("m", "2026-01-01T00:00:00Z", { sourceKind: "mail_thread" })).evidence?.source.startsWith("Mail thread"), true);
  assert.equal(timelineItem(tl("w", "2026-01-01T00:00:00Z", { sourceKind: "chat_window" })).evidence?.source.startsWith("WhatsApp chat"), true);
});

test("an item with no source has no Evidence, and a missing summary is said plainly", () => {
  const t = timelineItem(tl("x", "2026-01-01T00:00:00Z", { sourceKind: null, summary: null }));
  assert.equal(t.evidence, null);
  assert.equal(t.summary, "No summary was kept");
});

test("a withdrawn Person's page shows no Timeline; a missing id is missing; a failed load is an error", () => {
  const gone = personDetailView({ ok: true, ctx, person: person(ID1, { status: "withdrawn", facts: facts({ status: "withdrawn" }) }), timeline: [tl("a", "2026-01-01T00:00:00Z")] }, system);
  assert.equal(gone.state, "gone");
  assert.deepEqual(gone.timeline, []);
  assert.equal(personDetailView({ ok: true, ctx, person: null, timeline: [] }).state, "missing");
  assert.equal(personDetailView({ ok: false }).state, "error");
});
