// What an import leaves behind after identity resolution (tasks 19.3, 20.2): interactions, the import_existing_conversation
// Basis, promise due dates and the promise list with overdue marks. In-memory, with the Simulator and the real prompts.
// AC-R36.7, AC-R5.8, AC-R6.6, AC-R10.1, AC-R29.7, AC-R36.8
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMailbox, answerWhatsapp, chatWindows, startImport } from "../../src/modules/imports/index.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { contactFacts, conversationMessages, interactionRows, promiseLines, type ConversationItem } from "../../src/modules/imports/conversation.ts";
import { isOverdue, localDay, promiseDue } from "../../src/modules/imports/promises.ts";
import { identityUuid } from "../../src/modules/identity/pg-store.ts";
import type { IdentityPerson } from "../../src/modules/identity/index.ts";
import { importResultView } from "../../src/views/import-result.ts";
import { buildHarness, MEMBER } from "./import-fakes.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };
const enc = (s: string) => new TextEncoder().encode(s);
const PHONE_LABEL = "+91 99999 01234";

const CHAT = [
  `13/03/2024, 10:00 - ${PHONE_LABEL}: Namaste, we need 20 chairs for Sunrise School`,
  "13/03/2024, 10:05 - Ravi: Rs 40,000 for 20 chairs. I will send the revised quote by Friday",
  `14/03/2024, 09:00 - ${PHONE_LABEL}: Okay, waiting`,
].join("\n");

const MAILBOX = [
  "From a@example.com Mon Mar 25 10:00:00 2024",
  "From: Asha Rao <asha@school.example.com>",
  "To: me@shop.example.com",
  "Subject: Quote for chairs",
  "Message-ID: <m1@x.example.com>",
  "Date: Mon, 18 Mar 2024 10:00:00 +0000",
  "",
  "We need 20 chairs. What is the price?",
  "",
  "From a@example.com Mon Mar 25 10:00:00 2024",
  "From: Ravi <me@shop.example.com>",
  "To: asha@school.example.com",
  "Subject: Re: Quote for chairs",
  "Message-ID: <m2@x.example.com>",
  "In-Reply-To: <m1@x.example.com>",
  "References: <m1@x.example.com>",
  "Date: Tue, 19 Mar 2024 10:00:00 +0000",
  "",
  "Rs 40,000 for 20 chairs. I will send the brochure tomorrow.",
  "",
  "From a@example.com Mon Mar 25 10:00:00 2024",
  "From: Asha Rao <asha@school.example.com>",
  "To: me@shop.example.com",
  "Subject: Visit next month",
  "Message-ID: <m3@x.example.com>",
  "Date: Wed, 20 Mar 2024 10:00:00 +0000",
  "",
  "Not interested any more, thank you.",
  "",
].join("\n");

test("promise due dates come from simple rules: weekdays, kal tak, dates and relative words (AC-R5.8)", () => {
  const said = "2024-03-13"; // a Wednesday
  assert.equal(promiseDue("I will send the revised quote by Friday", said), "2024-03-15");
  assert.equal(promiseDue("Main kal tak sample set bhej dunga", said), "2024-03-14");
  assert.equal(promiseDue("Friday tak revised quote bhej dunga", said), "2024-03-15");
  assert.equal(promiseDue("I will confirm on 20/03", said), "2024-03-20");
  assert.equal(promiseDue("will share it by 5 April", said), "2024-04-05");
  assert.equal(promiseDue("will call by March 2nd", said), "2025-03-02");
  assert.equal(promiseDue("will send it by 2024-04-01", null), "2024-04-01");
  assert.equal(promiseDue("I will send it today", said), said);
  assert.equal(promiseDue("I will send it by Wednesday", said), said);
  assert.equal(promiseDue("I will send it next Wednesday", said), "2024-03-20");
  assert.equal(promiseDue("I will send it in 3 days", said), "2024-03-16");
  assert.equal(promiseDue("I will pay by end of the month", said), "2024-03-31");
  assert.equal(promiseDue("I will call you", said), null);
  assert.equal(promiseDue("I will send it by Friday", null), null);
  assert.equal(promiseDue("will send by 31/02", said), null);
  assert.equal(isOverdue("2024-03-15", "2024-03-16"), true);
  assert.equal(isOverdue("2024-03-16", "2024-03-16"), false);
  assert.equal(isOverdue(null, "2024-03-16"), false);
  assert.equal(localDay(new Date("2024-03-15T20:00:00Z"), "Asia/Kolkata"), "2024-03-16");
  assert.equal(localDay(new Date("2024-03-15T20:00:00Z"), "Not/AZone"), "2024-03-15");
});

const item = (over: Partial<ConversationItem> & { text: string }): ConversationItem => ({ id: "a1", uuid: "10000000-0000-4000-8000-000000000001", kind: "chat_window", occurredAt: null, authorLabel: "Asha", ...over });

test("chat windows and mail threads read back as messages with direction, time and text", () => {
  const chat = conversationMessages(item({ text: "[2024-03-13 10:00] Asha: Hi\nsecond line\n[2024-03-13 10:05] You: Hello" }));
  assert.deepEqual(
    chat.map((m) => [m.direction, m.from, m.at, m.text]),
    [
      // Local times as written, read in the default zone (Asia/Kolkata) and kept as UTC instants (CR2-R14.1).
      ["inbound", "Asha", "2024-03-13T04:30:00.000Z", "Hi\nsecond line"],
      ["outbound", "You", "2024-03-13T04:35:00.000Z", "Hello"],
    ],
  );
  const mail = conversationMessages(item({ kind: "mail_thread", occurredAt: "2024-03-18T10:00:00.000Z", text: "From: Asha <a@x.example.com>\nDate: 2024-03-18T10:00:00.000Z\nSubject: Quote\n\nBody one\n\nFrom: You\nDate: unknown\nSubject: Re: Quote\n\nBody two" }));
  assert.deepEqual(
    mail.map((m) => [m.direction, m.at, m.subject, m.text]),
    [
      ["inbound", "2024-03-18T10:00:00.000Z", "Quote", "Body one"],
      ["outbound", "2024-03-18T10:00:00.000Z", "Re: Quote", "Body two"],
    ],
  );
});

test("contact facts quote the mail header or the unsaved phone number exactly", () => {
  assert.deepEqual(contactFacts({ id: "s", text: "From: You\nDate: x\nSubject: y\n\nhi\n\nFrom: Asha <Asha@X.example.com>\nDate: x\nSubject: y\n\nok" }), [
    { kind: "email", value: "Asha@X.example.com", quote: "From: Asha <Asha@X.example.com>", confidence: "high" },
  ]);
  assert.deepEqual(contactFacts({ id: "s", text: `[2024-03-13 10:00] You: hi\n[2024-03-13 10:01] ${PHONE_LABEL}: hello` }), [
    { kind: "phone", value: PHONE_LABEL, quote: `[2024-03-13 10:01] ${PHONE_LABEL}: hello`, confidence: "high" },
  ]);
  assert.deepEqual(contactFacts({ id: "s", text: "[2024-03-13 10:00] Asha: hi" }), []);
});

test("overlapping chat windows give each message one interaction; inbound rows carry the clear no (AC-R5.9, AC-R10.1)", () => {
  const lines = Array.from({ length: 7 }, (_, i) => `1${i}/03/2024, 10:00 - ${i % 2 ? "Ravi" : "Asha"}: ${i === 6 ? "Not interested" : `message ${i}`}`);
  const windows = chatWindows(parse(lines.join("\n")), "Ravi", 3, 1);
  assert.ok(windows.length >= 3);
  const items = windows.map((w, i) => ({ id: `w${i}`, uuid: `10000000-0000-4000-8000-00000000000${i}`, kind: w.kind, occurredAt: w.occurredAt, authorLabel: w.authorLabel, text: w.text }));
  const person: IdentityPerson = { id: "p_w0", name: "Asha", organisation: null, emails: [], phones: [], facts: [], sourceItemIds: items.map((i) => i.id) };
  const rows = interactionRows(WS, "imp", items, new Map(items.map((i) => [i.id, person])));
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((r) => r.direction), ["inbound", "outbound", "inbound", "outbound", "inbound", "outbound", "inbound"]);
  assert.deepEqual(rows.map((r) => r.clearNo), [false, null, false, null, false, null, true]);
  assert.ok(rows.every((r) => r.personId === identityUuid(WS, "p_w0") && r.channel === "whatsapp"));
  assert.deepEqual(interactionRows(WS, "imp", [...items].reverse(), new Map(items.map((i) => [i.id, person]))), rows, "order of the items does not matter");
});

test("two people's threads holding the same reply at the same minute keep one interaction each (AC-R9.1)", () => {
  const thread = (who: string) => `From: You\nDate: 2026-11-20T10:00:00.000Z\nSubject: Hi\n\nJi, details bhej raha hoon.\n\nFrom: ${who}\nDate: 2026-11-21T10:00:00.000Z\nSubject: Re: Hi\n\nok`;
  const items = [
    { id: "a", uuid: "10000000-0000-4000-8000-00000000000a", kind: "mail_thread", occurredAt: null, authorLabel: null, text: thread("Asha <asha@example.com>") },
    { id: "b", uuid: "10000000-0000-4000-8000-00000000000b", kind: "mail_thread", occurredAt: null, authorLabel: null, text: thread("Ravi <ravi@example.com>") },
  ];
  const p = (id: string): IdentityPerson => ({ id, name: id, organisation: null, emails: [], phones: [], facts: [], sourceItemIds: [id.slice(2)] });
  const rows = interactionRows(WS, "imp", items, new Map([["a", p("p_a")], ["b", p("p_b")]]));
  assert.equal(rows.length, 4);
  for (const who of ["p_a", "p_b"]) assert.deepEqual(rows.filter((r) => r.personId === identityUuid(WS, who)).map((r) => r.direction).sort(), ["inbound", "outbound"]);
});

test("a WhatsApp import records interactions, the whatsapp Basis once, the user's promise date and a next action (AC-R36.7, AC-R36.8)", async () => {
  const h = await buildHarness({
    nextActionFacts: () => ({ status: "active", withdrawnAt: null, hasFollowUpBasis: true, awaitingMyReply: true, promiseDueDates: [], hotEventTimes: [], opportunity: null, saidNo: false, isMinor: false, lastRevivedAt: null }),
  });
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", enc(CHAT));
  assert.ok(s.ok);
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi" }), { ok: true, status: "processing" });
  const out = await h.run(id, CTX);
  const [person] = (await h.identityStore.load(WS)).people;
  assert.deepEqual(person.phones, ["+919999901234"]);
  const pid = identityUuid(WS, person.id);
  assert.deepEqual(out.ready, [{ personId: person.id, channel: "whatsapp" }]);

  const receipts = await h.consent.store.receiptsForPerson(WS, pid);
  assert.deepEqual(receipts.map((r) => [r.purpose, r.channel, r.basis, r.method, r.evidenceRef, r.capturedBy]), [["follow_up", "whatsapp", "voluntary_provision", "import_existing_conversation", `import:${id}`, MEMBER]]);
  assert.deepEqual([...h.interactions.values()].map((r) => [r.direction, r.occurredAt, r.clearNo]), [
    // 10:00, 10:05 and 09:00 in Asia/Kolkata, the workspace's default zone (CR2-R14.1).
    ["inbound", "2024-03-13T04:30:00.000Z", false],
    ["outbound", "2024-03-13T04:35:00.000Z", null],
    ["inbound", "2024-03-14T03:30:00.000Z", false],
  ]);
  assert.deepEqual([...h.dues.values()].map((d) => [d.personId, d.due]), [[pid, "2024-03-15"]]);
  assert.deepEqual(h.summaries.get(id), { recorded: 1, skipped: {}, interactions: 3 });
  assert.deepEqual([...h.nextRows.values()], [{ personId: pid, kind: "follow_up", reason: "You owe them a reply", dueOn: "2026-12-01" }]);

  // The same file again is the same import; running the steps again adds nothing.
  const again = await startImport(h.imports.store, WS, MEMBER, "whatsapp", enc(CHAT));
  assert.ok(again.ok && again.duplicate && again.id === id);
  const before = { i: [...h.interactions.values()], d: [...h.dues.values()], f: h.facts.all() };
  await h.run(id, CTX);
  assert.equal((await h.consent.store.receiptsForPerson(WS, pid)).length, 1);
  assert.deepEqual({ i: [...h.interactions.values()], d: [...h.dues.values()], f: h.facts.all() }, before);
});

test("a chat with a name saved instead of a number records no Basis and says why", async () => {
  const h = await buildHarness();
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", enc(CHAT.replaceAll(PHONE_LABEL, "Asha")));
  const id = s.ok ? s.id : "";
  await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi" });
  const out = await h.run(id, CTX);
  assert.deepEqual(h.summaries.get(id), { recorded: 0, skipped: { "no phone number in the chat": 1 }, interactions: 3 });
  assert.equal((await h.consent.store.allReceipts(WS)).length, 0);
  assert.deepEqual(out.ready, []);
  assert.equal(h.nextRows.size, 0);
});

test("a withdrawn person gets no new Basis from an import", async () => {
  const h = await buildHarness();
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", enc(CHAT));
  const id = s.ok ? s.id : "";
  await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi" });
  await h.pipeline.extract(id, CTX);
  const state = await h.pipeline.resolve(CTX);
  h.statuses.set(state.people[0].id, "withdrawn");
  await h.pipeline.finishImport(id, CTX);
  assert.deepEqual(h.summaries.get(id)?.skipped, { "withdrew or was erased": 1 });
  assert.equal((await h.consent.store.allReceipts(WS)).length, 0);
});

test("a mailbox import joins threads from one address, records the email Basis with the subject, and marks the clear no (AC-R6.6, AC-R36.7)", async () => {
  const h = await buildHarness();
  const s = await startImport(h.imports.store, WS, MEMBER, "mbox", enc(MAILBOX));
  assert.ok(s.ok);
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerMailbox(h.imports.store, WS, id, MEMBER, ["me@shop.example.com"]), { ok: true, status: "processing" });
  const out = await h.run(id, CTX);
  const people = (await h.identityStore.load(WS)).people;
  assert.equal(people.length, 1, "both threads are one person");
  assert.deepEqual(people[0].emails, ["asha@school.example.com"]);
  const receipts = await h.consent.store.receiptsForPerson(WS, identityUuid(WS, people[0].id));
  assert.deepEqual(receipts.map((r) => [r.channel, r.method]), [["email", "import_existing_conversation"]]);
  assert.ok(receipts[0].fieldHashes.subject, "the subject is part of the receipt");
  assert.deepEqual(out.ready.map((r) => r.channel), ["email"]);
  const rows = [...h.interactions.values()].sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1));
  assert.deepEqual(rows.map((r) => [r.channel, r.direction, r.clearNo]), [
    ["email", "inbound", false],
    ["email", "outbound", null],
    ["email", "inbound", true],
  ]);
  assert.deepEqual([...h.dues.values()].map((d) => d.due), ["2024-03-20"]);
});

test("the Import result page lists promises with who, what and by when, marking overdue ones, and the Basis sentence (AC-R5.8)", async () => {
  const items: ConversationItem[] = [item({ id: "s1", text: "[2024-03-13 10:05] You: I will send the revised quote by Friday\n[2024-03-14 09:00] Asha: I will confirm by 30/03" })];
  const lines = promiseLines(
    [
      { id: "f1", sourceId: "s1", value: "I will send the revised quote by Friday", quote: "[2024-03-13 10:05] You: I will send the revised quote by Friday" },
      { id: "f2", sourceId: "s1", value: "I will confirm by 30/03", quote: "[2024-03-14 09:00] Asha: I will confirm by 30/03" },
      { id: "f3", sourceId: "gone", value: "will call", quote: "will call" },
    ],
    items,
  );
  const v = importResultView("whatsapp", "done", { basis: { recorded: 0, skipped: { "no phone number in the chat": 1, "<b>made up</b>": 2 } } }, [], { lines, today: "2024-03-20" });
  assert.deepEqual(v.promises.map((p) => [p.who, p.what, p.due, p.overdue]), [
    ["You", "I will send the revised quote by Friday", "2024-03-15", true],
    ["Asha", "I will confirm by 30/03", "2024-03-30", false],
    ["Not clear who", "will call", "No date given", false],
  ]);
  assert.deepEqual(v.basis, { sentence: "No basis to follow up was recorded from this conversation.", skipped: ["1 person: no phone number in the chat"] });
  assert.equal(importResultView("whatsapp", "processing", { basis: { recorded: 1 } }, []).basis, null);
  assert.equal(importResultView("mbox", "done", { basis: { recorded: 2, skipped: {} } }, []).basis?.sentence, "A basis to follow up was recorded for 2 people, limited to this conversation's channel and subject.");
});
