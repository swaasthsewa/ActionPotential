// Property 3 (AC-P3), parse level: the same WhatsApp or mailbox file read twice gives the same people, messages and threads.
// Validates AC-R29.7 for the pure parsing and flow stages only. Whether the stored people, identities, facts, interactions and
// source items are the same after two imports needs the import pipeline and a database (task 20.3 stays unticked).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { parseMailbox } from "../../src/modules/import-mailbox/index.ts";
import { mailboxFlowView, whatsappFlowView } from "../../src/views/import-flows.ts";
import { mulberry32 } from "./consent-fakes.ts";

const ITERATIONS = 150;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261209) >>> 0;
const NAMES = ["Asha", "Ravi", "Meena", "Kiran"];
const WORDS = ["hello", "price", "नमस्ते", "quote", "ok", "tomorrow"];

function chatFile(rnd: () => number): string {
  const int = (k: number) => Math.floor(rnd() * k);
  const n = 1 + int(12);
  const lines: string[] = [];
  for (let i = 0; i < n; i++) {
    const day = String(1 + int(28)).padStart(2, "0");
    lines.push(`${day}/03/2024, ${String(int(24)).padStart(2, "0")}:${String(int(60)).padStart(2, "0")} - ${NAMES[int(NAMES.length)]}: ${WORDS[int(WORDS.length)]}`);
  }
  return lines.join("\n");
}

function mailFile(rnd: () => number): string {
  const int = (k: number) => Math.floor(rnd() * k);
  const n = 1 + int(8);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const h = [`From: ${NAMES[int(NAMES.length)]} <${NAMES[int(NAMES.length)].toLowerCase()}@example.com>`, `Subject: ${int(3) === 0 ? "Re: " : ""}Topic ${int(3)}`, `Message-ID: <m${i}@x>`, `Date: Mon, ${1 + int(27)} Mar 2024 10:00:00 +0000`];
    if (int(4) === 0) h.push("List-Unsubscribe: <mailto:u@example.com>");
    out.push(`From a@example.com Mon Mar 25 10:00:00 2024\n${h.join("\n")}\n\n${WORDS[int(WORDS.length)]}\n`);
  }
  return out.join("\n");
}

test(`reading a WhatsApp file twice gives the same result (${ITERATIONS} iterations, seed ${seed})`, () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const text = chatFile(mulberry32(seed + i));
    assert.deepEqual(parse(text), parse(text), `seed ${seed + i}`);
    assert.deepEqual(whatsappFlowView(parse(text), "Asha"), whatsappFlowView(parse(text), "Asha"), `seed ${seed + i}`);
  }
});

test(`reading a mailbox file twice gives the same result (${ITERATIONS} iterations, seed ${seed})`, () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const text = mailFile(mulberry32(seed + i));
    assert.deepEqual(parseMailbox(text), parseMailbox(text), `seed ${seed + i}`);
    assert.deepEqual(mailboxFlowView(parseMailbox(text), ["asha@example.com"]), mailboxFlowView(parseMailbox(text), ["asha@example.com"]), `seed ${seed + i}`);
  }
});
