// Import start and answer flow, simulated extraction and the Import result view (tasks 18.3, 19.3, 20.2).
// AC-R5.3b, AC-R5.4, AC-R5.5, AC-R6.4b, AC-R6.7, AC-R29.2, AC-R29.3, AC-R29.7, AC-R31.5, CR2-R44.1
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMailbox, answerWhatsapp, chatWindows, questionView, startImport, WINDOW_OVERLAP, WINDOW_SIZE, type ImportRow, type ImportWriteStore, type NewSourceItem } from "../../src/modules/imports/index.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { simulateExtract, sourcesOf } from "../../src/platform/simulators/extract-rules.ts";
import { SimulatorText } from "../../src/platform/simulators/index.ts";
import { wrapData } from "../../src/platform/ai-gateway/index.ts";
import { importResultView } from "../../src/views/import-result.ts";
import { buildSeed } from "../../seed/index.ts";
import { OWNER } from "../../seed/whatsapp.ts";
import { OWED_REPLY_SUBJECT, OWNER_ADDRESS } from "../../seed/mailbox.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const enc = (s: string) => new TextEncoder().encode(s);
const seed = buildSeed(new Date("2026-12-01T00:00:00Z"));

function memoryStore() {
  const rows = new Map<string, ImportRow & { hash: string; errors: string[] }>();
  const items = new Map<string, NewSourceItem[]>();
  const enqueued: string[] = [];
  let n = 0;
  const store: ImportWriteStore = {
    async create(_ws, i) {
      for (const r of rows.values()) if (r.source === i.source && r.hash === i.fileHash) return { id: r.id, created: false };
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      rows.set(id, { id, source: i.source, status: i.status, counts: i.counts, pendingText: i.pendingText, hash: i.fileHash, errors: i.errors });
      return { id, created: true };
    },
    async get(_ws, id) {
      const r = rows.get(id);
      return r ? { id: r.id, source: r.source, status: r.status, counts: r.counts, pendingText: r.pendingText } : null;
    },
    async finish(_ws, id, r) {
      const row = rows.get(id);
      if (!row || row.status !== "needs_answer") return false;
      Object.assign(row, { status: r.status, counts: r.counts, errors: r.errors, pendingText: null });
      items.set(id, r.items);
      if (r.items.length) enqueued.push(id);
      return true;
    },
  };
  return { store, rows, items, enqueued };
}

const chat = (lines: string[]) => lines.join("\n");
const TWO = chat(["12/03/2024, 10:00 - Asha: Hi, price for 20 chairs?", "12/03/2024, 10:05 - Ravi: Rs 40,000 for 20 chairs", "13/03/2024, 09:00 - Asha: Okay"]);

test("a chat starts as a question, and the same file again gives the same import (AC-R29.7)", async () => {
  const m = memoryStore();
  const a = await startImport(m.store, WS, MEMBER, "whatsapp", enc(TWO));
  assert.ok(a.ok && !a.duplicate);
  const b = await startImport(m.store, WS, MEMBER, "whatsapp", enc(TWO));
  assert.ok(b.ok && b.duplicate);
  assert.equal(a.ok && b.ok && a.id === b.id, true);
  assert.equal(m.rows.size, 1);
  const q = questionView((await m.store.get(WS, a.ok ? a.id : ""))!);
  assert.equal(q?.source === "whatsapp" && q.flow.step, "who_are_you");
});

test("unknown kinds, oversize, empty and mismatched files are refused with the reason, storing nothing (AC-R29.2, AC-R29.3)", async () => {
  const m = memoryStore();
  assert.deepEqual(await startImport(m.store, WS, MEMBER, "csv", enc(TWO)), { ok: false, code: "kind", message: "Choose a WhatsApp chat or a mailbox file." });
  const big = await startImport(m.store, WS, MEMBER, "whatsapp", new Uint8Array(50 * 1024 * 1024 + 1));
  assert.equal(big.ok === false && big.code, "too_large");
  const empty = await startImport(m.store, WS, MEMBER, "whatsapp", new Uint8Array(0));
  assert.equal(empty.ok, false);
  const png = await startImport(m.store, WS, MEMBER, "mbox", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]));
  assert.equal(png.ok, false);
  assert.equal(m.rows.size, 0);
});

test("answering who you are writes windows with your lines as You and starts the pipeline once (AC-R5.5)", async () => {
  const m = memoryStore();
  const s = await startImport(m.store, WS, MEMBER, "whatsapp", enc(TWO));
  assert.ok(s.ok);
  const id = s.ok ? s.id : "";
  assert.deepEqual(await answerWhatsapp(m.store, WS, id, MEMBER, {}), { ok: false, code: "question", message: "Choose which of these is you." });
  assert.deepEqual(await answerWhatsapp(m.store, WS, id, MEMBER, { me: "Ravi" }), { ok: true, status: "processing" });
  const items = m.items.get(id)!;
  assert.equal(items.length, 1);
  assert.equal(items[0].authorLabel, "Asha");
  assert.match(items[0].text, /^\[2024-03-12 10:00\] Asha: Hi, price for 20 chairs\?\n\[2024-03-12 10:05\] You: Rs 40,000 for 20 chairs/);
  assert.equal(m.rows.get(id)?.pendingText, null);
  assert.deepEqual(m.rows.get(id)?.counts, { total: 1, processed: 0, failed: 0, messages: 3, counterpart: "Asha", from: "2024-03-12", to: "2024-03-13" });
  // A second submit changes nothing and enqueues nothing.
  assert.equal((await answerWhatsapp(m.store, WS, id, MEMBER, { me: "Ravi" })).ok, false);
  assert.deepEqual(m.enqueued, [id]);
});

test("a group chat closed without buyers imports nobody: no Source_Items, no pipeline, the text is dropped (AC-R5.4, CR2-R44.1)", async () => {
  const m = memoryStore();
  const s = await startImport(m.store, WS, MEMBER, "whatsapp", enc(chat(["13/03/2024, 10:00 - Asha: Hi", "13/03/2024, 10:01 - Ravi: Hello", "13/03/2024, 10:02 - Kiran: Hey"])));
  const id = s.ok ? s.id : "";
  // W3-G7: "who you are" alone is not an answer for a group chat; the buyers are asked in the same form.
  assert.equal((await answerWhatsapp(m.store, WS, id, MEMBER, { me: "Ravi" })).ok, false);
  assert.deepEqual(await answerWhatsapp(m.store, WS, id, MEMBER, { close: true }), { ok: true, status: "refused" });
  assert.equal(m.rows.get(id)?.status, "refused");
  assert.match(m.rows.get(id)?.errors[0] ?? "", /No buyers were chosen, so nobody was imported from this group chat/);
  assert.deepEqual(m.items.get(id), []);
  assert.deepEqual(m.enqueued, []);
});

test("an ambiguous date order is asked first, and the answer is used (AC-R5.3b)", async () => {
  const m = memoryStore();
  const s = await startImport(m.store, WS, MEMBER, "whatsapp", enc(chat(["03/04/2024, 10:00 - Asha: Hi", "05/06/2024, 10:01 - Ravi: Hello"])));
  const id = s.ok ? s.id : "";
  const q = questionView((await m.store.get(WS, id))!);
  assert.equal(q?.source === "whatsapp" && q.flow.step, "date_order");
  assert.equal(questionView((await m.store.get(WS, id))!, "monthFirst")?.source === "whatsapp" && (questionView((await m.store.get(WS, id))!, "monthFirst") as { flow: { step: string } }).flow.step, "who_are_you");
  assert.equal((await answerWhatsapp(m.store, WS, id, MEMBER, { me: "Ravi" })).ok, false, "without the order the question stays");
  assert.deepEqual(await answerWhatsapp(m.store, WS, id, MEMBER, { me: "Ravi", dateOrder: "monthFirst" }), { ok: true, status: "processing" });
  // 10:00 on 4 March in Asia/Kolkata (CR2-R14.1).
  assert.equal(m.items.get(id)![0].occurredAt, "2024-03-04T04:30:00.000Z");
});

test("windows hold about 150 messages with 20 overlap", () => {
  const lines = Array.from({ length: 400 }, (_, i) => `12/03/2024, 10:${String(i % 60).padStart(2, "0")} - ${i % 2 ? "Ravi" : "Asha"}: message ${i}`);
  const w = chatWindows(parse(chat(lines)), "Ravi");
  const counts = w.map((x) => x.text.split("\n").length);
  assert.deepEqual(counts, [WINDOW_SIZE, WINDOW_SIZE, 400 - 2 * (WINDOW_SIZE - WINDOW_OVERLAP)]);
  assert.equal(w[1].text.split("\n")[0], w[0].text.split("\n")[WINDOW_SIZE - WINDOW_OVERLAP]);
});

test("the seed mailbox asks for your addresses, then keeps threads and finds the owed reply (AC-R6.4b, AC-R6.7)", async () => {
  const m = memoryStore();
  const s = await startImport(m.store, WS, MEMBER, "mbox", enc(seed.mailbox.mbox));
  assert.ok(s.ok);
  const id = s.ok ? s.id : "";
  const q = questionView((await m.store.get(WS, id))!);
  assert.ok(q?.source === "mbox");
  if (q?.source !== "mbox") return;
  assert.equal(q.kept + q.skipped, seed.mailbox.mailCount);
  assert.ok(q.addresses.some((a) => a.address === OWNER_ADDRESS));
  assert.deepEqual(await answerMailbox(m.store, WS, id, MEMBER, [OWNER_ADDRESS]), { ok: true, status: "processing" });
  const counts = m.rows.get(id)!.counts as { threads: number; skipped: Record<string, number>; oweReply: { subject: string }[] };
  assert.equal(counts.threads, seed.mailbox.threads);
  assert.equal(m.items.get(id)!.length, seed.mailbox.threads);
  assert.deepEqual(counts.oweReply.map((o) => o.subject.toLowerCase()), [OWED_REPLY_SUBJECT.toLowerCase()]);
  assert.ok(m.items.get(id)!.some((i) => /^From: You$/m.test(i.text)));
});

test("simulated extraction finds the seed chat's people, organisations, prices and promises, each quoting its source (AC-R31.5)", () => {
  const w = chatWindows(parse(seed.chat.text), OWNER);
  const facts = w.flatMap((x, i) => {
    const out = simulateExtract(wrapData([{ id: `w${i}`, text: x.text }])).facts;
    for (const f of out) assert.ok(x.text.includes(f.quote), `quote of ${f.kind} is in its source`);
    return out;
  });
  const values = (k: string) => [...new Set(facts.filter((f) => f.kind === k).map((f) => f.value))].sort();
  assert.deepEqual(values("person"), ["Meera Kapoor", "Priya Nair", "Rajiv Menon", "Sunita Verma"]);
  assert.deepEqual(values("organisation"), ["Kapoor Public School", "Verma Schools"]);
  assert.equal(values("price").length, 3);
  assert.equal(values("promise").length, 2);
  assert.ok(!values("person").includes(OWNER) && !values("person").includes("You"));
});

test("the Simulator uses the rules only when no fixture is registered, and sources round-trip through the data block", async () => {
  const data = wrapData([{ id: "a", text: "Asha: Rs 500 for 2 pens" }, { id: "b", text: "Ravi: ok" }]);
  assert.deepEqual(sourcesOf(data).map((x) => x.id), ["a", "b"]);
  const ruled = await new SimulatorText().generate({ purpose: "chat_extract", system: "", data });
  assert.ok((ruled.output as { facts: unknown[] }).facts.length > 0);
  const fixed = await new SimulatorText({ chat_extract: { facts: [] } }).generate({ purpose: "chat_extract", system: "", data });
  assert.deepEqual(fixed.output, { facts: [] });
  // A purpose with no rule gets an empty result (stall_reason has a rule since task 28.1: tests/unit/simulator-stall-reason.test.ts).
  const other = await new SimulatorText().generate({ purpose: "note_summarise", system: "", data });
  assert.deepEqual(other.output, { facts: [] });
});

test("the Import result groups facts with their quotes and reads the mailbox report from counts", () => {
  const v = importResultView("mbox", "done", { kept: 44, threads: 9, skipped: { newsletter: 96, bogus: 3 }, oweReply: [{ subject: "Quote", from: "a@x.test", lastAt: "2026-11-01T00:00:00Z" }] }, [
    { kind: "price", value: "Rs 500", quote: "Rs 500", confidence: "medium" },
    { kind: "person", value: "Asha", quote: "Asha", confidence: "low" },
    { kind: "price", value: "rs 500", quote: "rs 500 for pens", confidence: "high" },
  ]);
  assert.deepEqual(v.groups.map((g) => g.label), ["People", "Prices quoted"]);
  assert.equal(v.groups[0].facts[0].low, true);
  assert.deepEqual(v.groups[1].facts, [{ value: "Rs 500", quotes: ["Rs 500", "rs 500 for pens"], confidence: "high", low: false, simulated: false }]);
  assert.match(v.sentence ?? "", /^2 facts found, about 1 person\./);
  assert.deepEqual(v.mailbox?.skipped, [{ label: "Newsletters and mailing lists", count: 96 }]);
  assert.equal(v.mailbox?.oweReply[0].subject, "Quote");
  assert.equal(importResultView("whatsapp", "processing", {}, []).sentence, "The file is being read. Check again in a moment.");
});
