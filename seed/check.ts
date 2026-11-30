// Checks that a built Seed parses to the counts the demo promises (task 25.1). Used by `demo:refresh` and the tests.
import { parse } from "../src/modules/import-whatsapp/index.ts";
import { parseMailbox } from "../src/modules/import-mailbox/index.ts";
import { THREAD_COUNT, NEWSLETTER_COUNT, MAIL_COUNT } from "./mailbox.ts";
import { CHAT_MESSAGE_COUNT } from "./whatsapp.ts";
import type { Seed } from "./index.ts";

export function checkSeed(seed: Seed): string[] {
  const problems: string[] = [];
  const chat = parse(seed.chat.text);
  if (chat.messages.length !== CHAT_MESSAGE_COUNT) problems.push(`the chat has ${chat.messages.length} messages, not ${CHAT_MESSAGE_COUNT}`);
  if (chat.unparsed.length > 0) problems.push(`${chat.unparsed.length} chat lines did not parse`);
  if (chat.dateOrder.status !== "resolved") problems.push("the chat date order is not resolved");
  for (const f of seed.chat.facts) {
    if (!chat.messages[f.messageIndex]) problems.push(`fact "${f.value}" points at a missing message`);
  }
  const box = parseMailbox(seed.mailbox.mbox);
  const newsletters = box.skipped.filter((s) => s.reason === "newsletter").length;
  if (box.kept.length + box.skipped.length !== MAIL_COUNT) problems.push(`the mailbox has ${box.kept.length + box.skipped.length} mails, not ${MAIL_COUNT}`);
  if (newsletters !== NEWSLETTER_COUNT) problems.push(`${newsletters} newsletters, not ${NEWSLETTER_COUNT}`);
  if (box.threads.length !== THREAD_COUNT) problems.push(`${box.threads.length} threads, not ${THREAD_COUNT}`);
  return problems;
}
