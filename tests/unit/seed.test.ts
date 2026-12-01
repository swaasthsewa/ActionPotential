// Seed (task 25.1): AC-R13.4, AC-R13.7, AC-R13.8, AC-R49.12, AC-R24.7.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSeed, WORKSPACE_NAME } from "../../seed/index.ts";
import { checkSeed } from "../../seed/check.ts";
import { OWNER_ADDRESS, OWED_REPLY_SUBJECT } from "../../seed/mailbox.ts";
import { scanFiles, scanText } from "../../scripts/scan-secrets.ts";
import { walk } from "../../scripts/lib/files.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { parseMailbox } from "../../src/modules/import-mailbox/index.ts";
import { score, detectStalled, type Opportunity } from "../../src/modules/revival/index.ts";
import { isOverdue, promiseDue } from "../../src/modules/imports/promises.ts";

const AT = new Date("2026-12-01T09:00:00.000Z");
const CTX = { workspaceId: "11111111-1111-4111-8111-111111111111", clockOffsetDays: 0 };

test("the seed loads: its chat and mailbox parse to the promised counts", () => {
  const seed = buildSeed(AT);
  assert.equal(seed.workspaceName, WORKSPACE_NAME);
  assert.deepEqual(checkSeed(seed), []);
});

test("the secret scan passes on the seed sources and on everything the seed generates", () => {
  assert.deepEqual(scanFiles(walk("seed", () => true)), []);
  const seed = buildSeed(AT);
  assert.deepEqual(scanText("seed/chat.txt", seed.chat.text), []);
  assert.deepEqual(scanText("seed/mailbox.mbox", seed.mailbox.mbox), []);
  assert.deepEqual(scanText("seed/events.json", JSON.stringify(seed.events)), []);
});

test("the scan would catch a real phone number in the seed", () => {
  assert.equal(scanText("seed/x.ts", "+91 98765 43210").length, 1);
});

test("every date moves with the Clock and none is fixed", () => {
  const a = buildSeed(AT);
  const later = new Date(AT.getTime() + 30 * 86_400_000);
  const b = buildSeed(later);
  assert.notEqual(a.chat.text, b.chat.text);
  assert.notEqual(a.events[0]!.endsOn, b.events[0]!.endsOn);
  assert.deepEqual(checkSeed(b), []);
  assert.equal(buildSeed(AT).chat.text, a.chat.text, "the same Clock reading gives the same seed");
});

test("events: the expo ended yesterday, Priya Nair is in an earlier event, the admissions event is institutional", () => {
  const { events } = buildSeed(AT);
  const expo = events.find((e) => e.key === "expo")!;
  assert.equal(expo.endsOn, "2026-11-30");
  assert.ok(expo.captures.length >= 4 && expo.captures.some((c) => c.hot));
  const earlier = events.find((e) => e.key === "earlier_expo")!;
  assert.ok(earlier.endsOn < expo.startsOn);
  assert.deepEqual(earlier.captures.map((c) => c.name), ["Priya Nair"]);
  assert.ok(!expo.captures.some((c) => c.name === "Priya Nair"));
  assert.equal(events.find((e) => e.key === "open_house")!.kind, "institutional");
});

test("chat: 600 Hinglish messages with 4 people, 2 organisations, 3 prices and 2 promises, one overdue", () => {
  const seed = buildSeed(AT);
  const chat = parse(seed.chat.text);
  assert.equal(chat.messages.length, 600);
  const by = (k: string) => seed.chat.facts.filter((f) => f.kind === k);
  assert.equal(by("person").length, 4);
  assert.equal(by("organisation").length, 2);
  assert.equal(by("price").length, 3);
  assert.equal(by("promise").length, 2);
  // Each fact is quoted by the message it points at.
  for (const f of by("person").concat(by("organisation"))) {
    const m = chat.messages[f.messageIndex]!;
    assert.ok(m.text.includes(f.value) || m.sender === f.value, f.value);
  }
  for (const f of by("price")) assert.ok(chat.messages[f.messageIndex]!.text.replace(/,/g, "").includes(f.value), f.value);
  const promises = by("promise");
  assert.equal(promises.filter((p) => p.overdue).length, 1);
  for (const p of promises) assert.equal(p.overdue, new Date(p.dueAt!).getTime() < AT.getTime());
  // The import reads the due date from the words, so exactly one of the two is overdue on the Import page too (AC-R46.2).
  const today = AT.toISOString().slice(0, 10);
  const read = promises.map((p) => {
    const m = chat.messages[p.messageIndex]!;
    return isOverdue(promiseDue(m.text, m.at?.slice(0, 10) ?? null), today);
  });
  assert.deepEqual(read, promises.map((p) => p.overdue));
});

test("mailbox: 140 mails, 96 newsletters, 9 threads, and exactly one thread owes a reply", () => {
  const seed = buildSeed(AT);
  const r = parseMailbox(seed.mailbox.mbox);
  assert.equal(r.kept.length + r.skipped.length, 140);
  assert.equal(r.skipped.filter((s) => s.reason === "newsletter").length, 96);
  assert.equal(r.threads.length, 9);
  const owed = r.threads.filter((t) => {
    const last = r.kept[t.mailIndexes[t.mailIndexes.length - 1]!]!;
    return !(last.from ?? "").includes(OWNER_ADDRESS);
  });
  assert.deepEqual(owed.map((t) => t.subject.toLowerCase()), [OWED_REPLY_SUBJECT.toLowerCase()]);
});

test("the stalled deal scores 82 and is stalled at the Clock reading", () => {
  const d = buildSeed(AT).stalledDeal;
  const opp: Opportunity = {
    id: "o1",
    personId: "p1",
    status: "open",
    stage: d.stage,
    lastInteractionAt: d.lastInteractionAt,
    lastMessageFrom: d.lastMessageFrom,
    lastMessageClearNo: false,
    messageCount: d.messageCount,
    meetingCount: d.meetingCount,
    valueQuoted: d.valueQuoted,
    recent: [],
  };
  assert.equal(detectStalled([opp], CTX, 45, () => AT).length, 1);
  assert.equal(score(opp, d.stallReason, AT).score, d.expectedScore);
  assert.equal(d.summary, "Went quiet after the price, 4 months ago, score 82.");
});
