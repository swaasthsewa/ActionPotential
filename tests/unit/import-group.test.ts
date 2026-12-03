// WhatsApp group chats and multi-party mail (CR-02 W3-G7, decision D7): CR2-R44.1, CR2-R44.2, CR1-R50.9 (one owner per sender).
// A group import asks who the user is and which participants are buyers, then makes one person per chosen buyer with no basis;
// the business's own numbers, addresses and name are never offered. A mail thread with several outside senders gives each
// sender their own person. In-memory, with the Simulator and the real prompts. Synthetic names, example.com and +91 99999 0xxxx.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMailbox, answerWhatsapp, groupChatWindows, questionView, startImport, type ImportRow } from "../../src/modules/imports/index.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { chosenBuyers, groupMessagesFor, isOwnParticipant, MAX_GROUP_BUYERS, plainLabel } from "../../src/modules/import-whatsapp/group.ts";
import { parseMailbox, type ParsedMail } from "../../src/modules/import-mailbox/index.ts";
import { fromAddress, outsideSenders, splitBySender } from "../../src/modules/import-mailbox/senders.ts";
import { GROUP_TEXT, whatsappFlowView } from "../../src/views/import-flows.ts";
import { importResultView } from "../../src/views/import-result.ts";
import { SKIP_REASONS } from "../../src/modules/imports/conversation.ts";
import type { IdentityPerson } from "../../src/modules/identity/index.ts";
import { buildHarness, MEMBER } from "./import-fakes.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const CTX = { workspaceId: WS, clockOffsetDays: 0 };
const enc = (s: string) => new TextEncoder().encode(s);

const BUYER_PHONE = "+91 99999 01111";
/** The business's second number, as WhatsApp shows an unsaved number: wrapped in bidi marks. */
const OWN_PHONE = "\u202A+91 99999 00001\u202C";
const OWN = { phones: ["+919999900001"], emails: ["office@shop.example.com"] };

const GROUP = [
  "13/03/2024, 10:00 - Ravi: Namaste everyone, the new catalogue is out",
  `13/03/2024, 10:02 - ${BUYER_PHONE}: We need 20 chairs for Sunrise School`,
  "13/03/2024, 10:03 - Kiran Saved: Price for 50 desks please",
  "13/03/2024, 10:04 - Dev: Thanks for sharing",
  `13/03/2024, 10:05 - ${OWN_PHONE}: Rs 40,000 for 20 chairs and Rs 90,000 for 50 desks`,
  "13/03/2024, 10:06 - Ravi: I will send the revised quote by Friday",
  "14/03/2024, 09:00 - Kiran Saved: Rs 85,000 for 50 desks works for us",
  `14/03/2024, 09:05 - ${BUYER_PHONE}: Okay, waiting`,
  "14/03/2024, 09:10 - Sharma Office Supplies: Stock is ready in the store",
].join("\n");

const listed = (people: IdentityPerson[]) => people.filter((p) => p.mentionOnly !== true);

// ---------- group detection and the participant list ----------

test("a WhatsApp export where more than two people wrote asks who you are and which are buyers (CR2-R44.1)", () => {
  const v = whatsappFlowView(parse(GROUP), null, { groups: true, own: { ...OWN, names: ["Sharma Office Supplies"] } });
  assert.equal(v.step, "group_buyers");
  if (v.step !== "group_buyers") return;
  assert.equal(v.sentence, "Which of these is you?");
  assert.equal(v.buyersSentence, "Which of these are buyers?");
  assert.equal(v.messageCount, 9);
  assert.deepEqual(v.range, { from: "2024-03-13", to: "2024-03-14" });
  // Everyone who wrote may be "you"; the business's own number and name are never buyer candidates.
  assert.deepEqual(v.participants.map((p) => p.name), ["Ravi", BUYER_PHONE, "Kiran Saved", "Dev", OWN_PHONE, "Sharma Office Supplies"]);
  assert.deepEqual(v.candidates.map((p) => [p.name, p.messageCount]), [["Ravi", 2], [BUYER_PHONE, 2], ["Kiran Saved", 2], ["Dev", 1]]);
  assert.equal(v.ownLeftOut, 2);
});

test("a one-to-one chat and a pasted group keep their flows: ready, and refused as before (AC-R5.4)", () => {
  const two = "13/03/2024, 10:00 - Asha: Hi\n13/03/2024, 10:01 - Ravi: Hello";
  assert.equal(whatsappFlowView(parse(two), "Ravi", { groups: true, own: OWN }).step, "ready");
  assert.equal(whatsappFlowView(parse(GROUP), "Ravi").step, "group_chat", "without groups (a paste) a group is refused");
});

test("own participants are matched by number (marks and spacing ignored), address and folded name", () => {
  const own = { ...OWN, names: ["Sharma  Office Supplies"] };
  assert.equal(plainLabel(OWN_PHONE), "+91 99999 00001");
  assert.equal(isOwnParticipant(OWN_PHONE, own), true);
  assert.equal(isOwnParticipant("+91 9999900001", own), true);
  assert.equal(isOwnParticipant("99999 00001", own), true, "a bare Indian mobile number is read as +91");
  assert.equal(isOwnParticipant("Office@Shop.example.com", own), true);
  assert.equal(isOwnParticipant("sharma office supplies", own), true);
  assert.equal(isOwnParticipant(BUYER_PHONE, own), false);
  assert.equal(isOwnParticipant("Sharma", own), false, "only the whole name matches");
  assert.equal(isOwnParticipant(OWN_PHONE, null), false);
});

test("chosen buyers keep the participants' order and drop the user, the business and names not in the chat", () => {
  const names = ["Ravi", BUYER_PHONE, "Kiran Saved", "Dev", OWN_PHONE];
  assert.deepEqual(chosenBuyers(names, "Ravi", ["Kiran Saved", "Ravi", OWN_PHONE, "Nobody", BUYER_PHONE, "Kiran Saved"], OWN), [BUYER_PHONE, "Kiran Saved"]);
  const msgs = parse(GROUP).messages;
  assert.deepEqual(groupMessagesFor(msgs, "Ravi", "Kiran Saved").map((m) => m.sender), ["Ravi", "Kiran Saved", "Ravi", "Kiran Saved"]);
});

test("the answer needs you and 1 to 50 buyers; anything else asks again with fixed words", () => {
  const r = parse(GROUP);
  const opts = { groups: true, own: OWN };
  assert.equal(whatsappFlowView(r, null, { ...opts, buyers: ["Dev"] }).step, "group_buyers", "who you are is missing");
  assert.equal(whatsappFlowView(r, "Ravi", { ...opts, buyers: [] }).step, "group_buyers", "no buyer ticked");
  assert.equal(whatsappFlowView(r, "Ravi", { ...opts, buyers: ["Ravi", OWN_PHONE] }).step, "group_buyers", "only yourself and the business ticked");
  const ready = whatsappFlowView(r, "Ravi", { ...opts, buyers: ["Kiran Saved", BUYER_PHONE] });
  assert.equal(ready.step, "group_ready");
  if (ready.step === "group_ready") {
    assert.deepEqual(ready.buyers, [BUYER_PHONE, "Kiran Saved"]);
    assert.equal(ready.participantCount, 6);
    assert.equal(ready.ownLeftOut, 1);
    assert.equal(ready.sentence, "Ready to read the group chat for 2 buyers.");
  }
  // More buyers than one import takes.
  const many = Array.from({ length: MAX_GROUP_BUYERS + 1 }, (_, i) => `13/03/2024, 10:${String(i % 60).padStart(2, "0")} - Buyer ${i}: hello`);
  const big = parse(["13/03/2024, 09:00 - Ravi: hi", ...many].join("\n"));
  assert.equal(whatsappFlowView(big, "Ravi", { groups: true, buyers: many.map((_, i) => `Buyer ${i}`) }).step, "group_buyers");
  assert.equal(whatsappFlowView(big, "Ravi", { groups: true, buyers: many.slice(0, MAX_GROUP_BUYERS).map((_, i) => `Buyer ${i}`) }).step, "group_ready");
  // A group where only you and the business wrote has nobody to import.
  const onlyOwn = parse(["13/03/2024, 10:00 - Ravi: hi", `13/03/2024, 10:01 - ${OWN_PHONE}: hello`, "13/03/2024, 10:02 - Sharma Office Supplies: ok"].join("\n"));
  const v = whatsappFlowView(onlyOwn, "Ravi", { groups: true, own: { ...OWN, names: ["Sharma Office Supplies"] } });
  assert.deepEqual(v, { step: "empty", sentence: GROUP_TEXT.onlyOwn });
});

test("a buyer's windows hold only the buyer's lines and the user's, labelled with the buyer, even a saved-name buyer", () => {
  const r = parse(GROUP);
  const items = groupChatWindows(r, "Ravi", [BUYER_PHONE, "Kiran Saved"]);
  assert.deepEqual(items.map((i) => i.authorLabel), [BUYER_PHONE, "Kiran Saved"]);
  assert.deepEqual(items[1]!.text.split("\n"), [
    "[2024-03-13 10:00] You: Namaste everyone, the new catalogue is out",
    "[2024-03-13 10:03] Kiran Saved: Price for 50 desks please",
    "[2024-03-13 10:06] You: I will send the revised quote by Friday",
    "[2024-03-14 09:00] Kiran Saved: Rs 85,000 for 50 desks works for us",
  ]);
  for (const it of items) {
    assert.doesNotMatch(it.text, /Dev:|Rs 40,000|Sharma Office Supplies|99999 00001/, "people not chosen and the business are in no window");
  }
  // A window with none of the buyer's own lines is left out.
  const lots = ["13/03/2024, 09:00 - Asha: one line", ...Array.from({ length: 200 }, (_, i) => `13/03/2024, 10:${String(i % 60).padStart(2, "0")} - Ravi: note ${i}`), "13/03/2024, 11:00 - Dev: hi"];
  const w = groupChatWindows(parse(lots.join("\n")), "Ravi", ["Asha"], { size: 50, overlap: 10 });
  assert.equal(w.length, 1);
  assert.match(w[0]!.text, /Asha: one line/);
});

// ---------- the group flow end to end ----------

function groupRow(id: string, pendingText: string): ImportRow {
  return { id, source: "whatsapp", status: "needs_answer", counts: {}, pendingText, businessName: "Sharma Office Supplies" };
}

test("the question leaves out the business's own number and the Workspace's name", () => {
  const q = questionView(groupRow("x", GROUP), undefined, OWN);
  assert.ok(q?.source === "whatsapp" && q.flow.step === "group_buyers");
  if (q?.source === "whatsapp" && q.flow.step === "group_buyers") assert.deepEqual(q.flow.candidates.map((c) => c.name), ["Ravi", BUYER_PHONE, "Kiran Saved", "Dev"]);
});

test("a group import makes one person per chosen buyer, keeps each fact with its buyer, and records no basis (CR2-R44.1)", async () => {
  const h = await buildHarness();
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", enc(GROUP));
  assert.ok(s.ok);
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi" }, OWN), { ok: false, code: "question", message: GROUP_TEXT.error });
  // The own number ticked by hand is dropped; Dev is not chosen.
  assert.deepEqual(await answerWhatsapp(h.imports.store, WS, id, MEMBER, { me: "Ravi", buyers: [BUYER_PHONE, "Kiran Saved", OWN_PHONE] }, OWN), { ok: true, status: "processing" });
  const counts = h.imports.rows.get(id)!.counts;
  assert.deepEqual(counts.group, { participants: 6, buyers: 2, ownLeftOut: 1 });
  assert.equal(counts.counterpart, null);
  const out = await h.run(id, CTX);

  const people = listed((await h.identityStore.load(WS)).people);
  assert.equal(people.length, 2, "one person per chosen buyer, nobody else");
  const phoneBuyer = people.find((p) => p.phones.includes("+919999901111"));
  const savedBuyer = people.find((p) => p.name === "Kiran Saved");
  assert.ok(phoneBuyer && savedBuyer);
  assert.deepEqual(savedBuyer.phones, [], "a saved-name participant has no number in the export");
  assert.ok(!people.some((p) => p.phones.includes("+919999900001") || p.name === "Dev" || p.name === "Sharma Office Supplies"));

  // Each fact stays with the buyer whose windows hold it.
  const items = h.imports.items.get(id)!;
  const ownerOf = (sourceId: string) => people.find((p) => p.sourceItemIds.includes(sourceId));
  const prices = h.facts.all().filter((f) => f.kind === "price");
  assert.deepEqual(prices.map((f) => [f.value, ownerOf(f.sourceId)?.name]), [["Rs 85,000 for 50 desks", "Kiran Saved"]]);
  assert.ok(!h.facts.all().some((f) => /Dev:|Rs 40,000/.test(f.quote)));
  assert.equal(items.length, 2);

  // No basis from a group: no receipt, the reason in the summary, no next action; the user's promise is due for each buyer.
  assert.equal((await h.consent.store.allReceipts(WS)).length, 0);
  assert.deepEqual(h.summaries.get(id), { recorded: 0, skipped: { [SKIP_REASONS.group]: 2 }, interactions: 8 });
  assert.deepEqual(out.ready, []);
  assert.equal(h.nextRows.size, 0);
  assert.deepEqual([...h.dues.values()].map((d) => d.due), ["2024-03-15", "2024-03-15"]);

  // The result says it was a group chat and does not ask for a number.
  const v = importResultView("whatsapp", "done", { ...counts, basis: h.summaries.get(id) }, []);
  assert.equal(v.chat?.group?.sentence, "Group chat: 2 buyers chosen out of 6 people who wrote. Only the buyers were imported, one person each. 1 person is your business's own and was not offered.");
  assert.equal(v.contact, null);
  assert.deepEqual(v.basis?.skipped, ["2 people: no basis is assumed from a group chat"]);
});

test("a group closed with no buyers is refused with the reason and imports nobody", async () => {
  const h = await buildHarness();
  const s = await startImport(h.imports.store, WS, MEMBER, "whatsapp", enc(GROUP));
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerWhatsapp(h.imports.store, WS, id, MEMBER, { close: true }, OWN), { ok: true, status: "refused" });
  assert.deepEqual(h.imports.rows.get(id)?.errors, [GROUP_TEXT.none]);
  assert.deepEqual(h.imports.started, []);
});

// ---------- multi-party mail ----------

const mail = (h: Record<string, string>, body: string) =>
  ["From x@example.com Mon Mar 25 10:00:00 2024", ...Object.entries(h).map(([k, v]) => `${k}: ${v}`), "", body, ""].join("\n");

const THREAD = [
  mail({ From: "Asha Rao <asha@school.example.com>", To: "me@shop.example.com, kiran@school.example.com", Subject: "Desks and chairs", "Message-ID": "<g1@x.example.com>", Date: "Mon, 18 Mar 2024 10:00:00 +0000" }, "We need 20 chairs. What is the price?"),
  mail({ From: "Kiran Rao <kiran@school.example.com>", To: "me@shop.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<g2@x.example.com>", "In-Reply-To": "<g1@x.example.com>", References: "<g1@x.example.com>", Date: "Mon, 18 Mar 2024 11:00:00 +0000" }, "We also need 50 desks for the library."),
  mail({ From: "Ravi <me@shop.example.com>", To: "asha@school.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<g3@x.example.com>", "In-Reply-To": "<g2@x.example.com>", References: "<g1@x.example.com> <g2@x.example.com>", Date: "Tue, 19 Mar 2024 10:00:00 +0000" }, "Rs 40,000 for 20 chairs and Rs 90,000 for 50 desks."),
  mail({ From: "Office <office@shop.example.com>", To: "asha@school.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<g4@x.example.com>", "In-Reply-To": "<g3@x.example.com>", References: "<g3@x.example.com>", Date: "Tue, 19 Mar 2024 12:00:00 +0000" }, "Delivery takes one week from the order."),
  mail({ From: "Asha Rao <asha@school.example.com>", To: "me@shop.example.com", Subject: "Re: Desks and chairs", "Message-ID": "<g5@x.example.com>", "In-Reply-To": "<g4@x.example.com>", References: "<g4@x.example.com>", Date: "Wed, 20 Mar 2024 10:00:00 +0000" }, "Rs 38,000 for the chairs would work for us."),
].join("\n");

const fakeMail = (index: number, from: string | null): ParsedMail => ({ index, from } as unknown as ParsedMail);

test("a thread splits by outside sender; one outside sender and the business's own mails keep one part (CR1-R50.9)", () => {
  const own = new Set(["me@shop.example.com", "office@shop.example.com"]);
  assert.equal(fromAddress("Asha <ASHA@school.example.com>"), "asha@school.example.com");
  assert.equal(fromAddress("Unknown sender"), null);
  const mails = [fakeMail(0, "A <a@x.example.com>"), fakeMail(1, "Me <me@shop.example.com>"), fakeMail(2, "No address"), fakeMail(3, "B <b@x.example.com>"), fakeMail(4, "Office <office@shop.example.com>")];
  assert.deepEqual(outsideSenders(mails, own), ["a@x.example.com", "b@x.example.com"]);
  assert.deepEqual(splitBySender(mails, own).map((p) => [p.sender, p.mails.map((m) => m.index)]), [
    ["a@x.example.com", [0, 1, 2, 4]],
    ["b@x.example.com", [1, 2, 3, 4]],
  ]);
  const one = [mails[0]!, mails[1]!, mails[2]!];
  assert.deepEqual(splitBySender(one, own).map((p) => [p.sender, p.mails.map((m) => m.index)]), [["a@x.example.com", [0, 1, 2]]]);
  assert.deepEqual(splitBySender([mails[1]!], own).map((p) => p.sender), [null]);
});

test("the mailbox question lists the business's own addresses apart; they count as yours", () => {
  const row: ImportRow = { id: "m", source: "mbox", status: "needs_answer", counts: {}, pendingText: THREAD };
  const q = questionView(row, undefined, OWN);
  assert.ok(q?.source === "mbox");
  if (q?.source !== "mbox") return;
  assert.deepEqual(q.ownAddresses.map((a) => a.address), ["office@shop.example.com"]);
  assert.ok(!q.addresses.some((a) => a.address === "office@shop.example.com"));
  assert.ok(q.addresses.some((a) => a.address === "me@shop.example.com"));
});

test("a multi-party thread gives each sender their own person, with their own facts and basis (CR2-R44.2)", async () => {
  const h = await buildHarness();
  assert.equal(parseMailbox(THREAD).threads.length, 1);
  const s = await startImport(h.imports.store, WS, MEMBER, "mbox", enc(THREAD));
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerMailbox(h.imports.store, WS, id, MEMBER, ["me@shop.example.com"], OWN), { ok: true, status: "processing" });
  const items = h.imports.items.get(id)!;
  assert.deepEqual(items.map((i) => i.authorLabel), ["asha@school.example.com", "kiran@school.example.com"]);
  // The business's office address is the user's own mail, in both parts; nobody else's mail is in a sender's part.
  for (const it of items) assert.match(it.text, /^From: You\nDate: .*\nSubject: Re: Desks and chairs\n\nDelivery takes one week/m);
  assert.doesNotMatch(items[0]!.text, /Kiran Rao/);
  assert.doesNotMatch(items[1]!.text, /Asha Rao/);
  const counts = h.imports.rows.get(id)!.counts;
  assert.equal(counts.multiParty, 1);
  assert.equal(counts.threads, 1);
  assert.equal(counts.myAddresses, 2);

  await h.run(id, CTX);
  const people = listed((await h.identityStore.load(WS)).people);
  assert.deepEqual(people.map((p) => p.emails).sort(), [["asha@school.example.com"], ["kiran@school.example.com"]]);
  assert.ok(!people.some((p) => p.emails.some((e) => e.endsWith("@shop.example.com"))), "the workspace's own addresses are not people");
  const ownerOf = (sourceId: string) => people.find((p) => p.sourceItemIds.includes(sourceId))?.emails[0];
  const theirs = h.facts.all().filter((f) => f.kind === "need" || (f.kind === "price" && f.value.startsWith("Rs 38,000")));
  assert.deepEqual(theirs.map((f) => [f.value, ownerOf(f.sourceId)]).sort(), [
    ["Rs 38,000 for the", "asha@school.example.com"],
    ["We need 20 chairs", "asha@school.example.com"],
    ["need 50 desks for the library", "kiran@school.example.com"],
  ]);
  const receipts = await h.consent.store.allReceipts(WS);
  assert.deepEqual(receipts.map((r) => [r.channel, r.method]), [["email", "import_existing_conversation"], ["email", "import_existing_conversation"]]);
  const v = importResultView("mbox", "done", counts, []);
  assert.equal(v.multiParty, "1 thread had more than one sender outside your business, so each sender was read as their own person.");
});

test("a one-to-one thread is one Source_Item exactly as before, and its counts carry no split", async () => {
  const h = await buildHarness();
  const single = THREAD.split("\nFrom x@example.com").slice(0, 1).join("") + "\n" + mail({ From: "Ravi <me@shop.example.com>", Subject: "Re: Desks and chairs", "Message-ID": "<s2@x.example.com>", "In-Reply-To": "<g1@x.example.com>", Date: "Tue, 19 Mar 2024 10:00:00 +0000" }, "Rs 40,000 for 20 chairs.");
  const s = await startImport(h.imports.store, WS, MEMBER, "mbox", enc(single));
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerMailbox(h.imports.store, WS, id, MEMBER, ["me@shop.example.com"]), { ok: true, status: "processing" });
  const items = h.imports.items.get(id)!;
  assert.equal(items.length, 1);
  assert.equal(items[0]!.authorLabel, "asha@school.example.com");
  assert.equal(
    items[0]!.text,
    "From: Asha Rao <asha@school.example.com>\nDate: 2024-03-18T10:00:00.000Z\nSubject: Desks and chairs\n\nWe need 20 chairs. What is the price?\n\nFrom: You\nDate: 2024-03-19T10:00:00.000Z\nSubject: Re: Desks and chairs\n\nRs 40,000 for 20 chairs.",
  );
  assert.equal(Object.hasOwn(h.imports.rows.get(id)!.counts, "multiParty"), false);
});
