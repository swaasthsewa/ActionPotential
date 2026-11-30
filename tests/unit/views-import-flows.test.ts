// Tests for the WhatsApp and mailbox flow view-models (tasks 19.3, 20.2). All names and addresses are invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { parseMailbox } from "../../src/modules/import-mailbox/index.ts";
import { GROUP_CHAT_TEXT, mailboxFlowView, participantsOf, whatsappFlowView } from "../../src/views/import-flows.ts";

const chat = (lines: string[]) => lines.join("\n");
const TWO = chat(["25/03/2024, 10:00 - Asha: Hello", "25/03/2024, 10:01 - Ravi: Hi Asha", "26/03/2024, 09:00 - Asha: Price?"]);

test("a parsed chat asks which sender is the user, with count and date range", () => {
  const v = whatsappFlowView(parse(TWO));
  assert.equal(v.step, "who_are_you");
  if (v.step !== "who_are_you") return;
  assert.equal(v.sentence, "Which of these is you?");
  assert.equal(v.messageCount, 3);
  assert.deepEqual(v.range, { from: "2024-03-25", to: "2024-03-26" });
  assert.deepEqual(v.participants, [{ name: "Asha", messageCount: 2 }, { name: "Ravi", messageCount: 1 }]);
});

test("an answer that is not a participant asks again; a valid answer is ready", () => {
  assert.equal(whatsappFlowView(parse(TWO), "Nobody").step, "who_are_you");
  const v = whatsappFlowView(parse(TWO), "Asha");
  assert.equal(v.step, "ready");
  if (v.step === "ready") assert.equal(v.counterpart, "Ravi");
});

test("more than one sender besides the user is a group chat and imports nobody", () => {
  const g = chat([TWO, "26/03/2024, 09:05 - Meena: Hello all"]);
  const v = whatsappFlowView(parse(g), "Asha");
  assert.equal(v.step, "group_chat");
  if (v.step === "group_chat") {
    assert.equal(v.sentence, GROUP_CHAT_TEXT);
    assert.deepEqual(v.counterparts, ["Ravi", "Meena"]);
  }
});

test("both date orders possible asks for the order before the sender question", () => {
  const v = whatsappFlowView(parse("03/04/2024, 10:00 - Asha: Hello\n03/04/2024, 10:01 - Ravi: Hi"));
  assert.equal(v.step, "date_order");
  if (v.step === "date_order") assert.deepEqual(v.options.map((o) => o.value).sort(), ["dayFirst", "monthFirst"]);
});

test("empty and unreadable inputs stop with a plain sentence", () => {
  assert.equal(whatsappFlowView(parse("")).step, "empty");
  assert.equal(whatsappFlowView(parse(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).step, "unreadable");
  assert.deepEqual(participantsOf({ messages: [] }), []);
});

const mail = (h: Record<string, string>, body = "Hello") =>
  `From x@example.com Mon Mar 25 10:00:00 2024\n` + Object.entries({ Subject: "Quote", ...h }).map(([k, v]) => `${k}: ${v}`).join("\n") + `\n\n${body}\n`;

test("mailbox report counts kept and skipped mails with reasons, and lists threads that owe a reply", () => {
  const box = [
    mail({ From: "Ravi <ravi@example.com>", "Message-ID": "<a@x>", Date: "Mon, 25 Mar 2024 10:00:00 +0000", Subject: "Quote please" }),
    mail({ From: "Shop <news@example.com>", "Message-ID": "<n@x>", "List-Unsubscribe": "<mailto:u@example.com>", Date: "Mon, 25 Mar 2024 11:00:00 +0000", Subject: "Sale" }),
    mail({ From: "Asha <asha@example.com>", "Message-ID": "<b@x>", Date: "Mon, 25 Mar 2024 12:00:00 +0000", Subject: "Other topic" }),
    mail({ From: "Meena <meena@example.com>", "Message-ID": "<c@x>", "In-Reply-To": "<b@x>", Date: "Mon, 25 Mar 2024 13:00:00 +0000", Subject: "Re: Other topic" }),
    mail({ From: "Asha <asha@example.com>", "Message-ID": "<d@x>", "In-Reply-To": "<c@x>", Date: "Mon, 25 Mar 2024 14:00:00 +0000", Subject: "Re: Other topic" }),
  ].join("\n");
  const v = mailboxFlowView(parseMailbox(box), ["Asha@Example.com"]);
  assert.equal(v.kept, 4);
  assert.deepEqual(v.skipped, [{ reason: "newsletter", label: "Newsletters and mailing lists", count: 1 }]);
  assert.deepEqual(v.oweReply.map((o) => o.from), ["ravi@example.com"]);
  assert.equal(v.threads.filter((t) => t.owesReply).length, 1);
});

test("an oversized mailbox is refused with the parser's text", () => {
  const v = mailboxFlowView({ kept: [], skipped: [], threads: [], failed: [], issue: "too_large", counts: { kept: 0, skipped: 0, failed: 0, threads: 0, bodyEmpty: 0 }, refusal: "Too big." }, []);
  assert.equal(v.sentence, "Too big.");
});
