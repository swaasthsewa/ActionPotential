// Single mail files, windows-1252 mail and refusal texts (task 6.1): CR1-R6.1, CR1-R6.2, CR1-R6.3, AC-R6.1, AC-R29.3.
// All names and addresses are invented (reserved example domains).
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMailbox, questionView, startImport, type ImportRow, type ImportWriteStore, type NewSourceItem } from "../../src/modules/imports/index.ts";
import { parseMailbox } from "../../src/modules/import-mailbox/index.ts";
import { inspect, REFUSAL_CODES, sniff } from "../../src/modules/upload/index.ts";
import { IMPORT_ERRORS, importErrorText, type ImportErrorCode } from "../../src/views/imports-new.ts";

const WS = "11111111-1111-4111-8111-111111111111";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const enc = (s: string) => new TextEncoder().encode(s);
/** One byte per character (all below 0x100), as a windows-1252 mail app writes them. */
const bytes1252 = (s: string) => Uint8Array.from(s, (c) => {
  const code = c.charCodeAt(0);
  assert.ok(code < 0x100, "test text must be single-byte");
  return code;
});

const EML = [
  "From: Ravi Sample <ravi@example.com>",
  "To: Asha Test <asha@example.com>",
  "Subject: Chairs for the fair",
  "Date: Mon, 25 Mar 2024 10:00:00 +0000",
  "Message-ID: <one@example.com>",
  "MIME-Version: 1.0",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Hello Asha, can you send a price for 20 chairs?",
  "",
].join("\n");

const EML_1252 = [
  "From: Ren\u00e9e Sample <renee@example.com>",
  "To: Asha Test <asha@example.com>",
  "Subject: Caf\u00e9 chairs for the fair",
  "Date: Tue, 26 Mar 2024 10:00:00 +0000",
  "Message-ID: <cafe@example.com>",
  "MIME-Version: 1.0",
  "Content-Type: text/plain; charset=windows-1252",
  "Content-Transfer-Encoding: 8bit",
  "",
  "Hello Asha, the caf\u00e9 needs 20 chairs. Can you send a price?",
  "",
].join("\r\n");

function memoryStore() {
  const rows = new Map<string, ImportRow & { hash: string }>();
  const items = new Map<string, NewSourceItem[]>();
  let n = 0;
  const store: ImportWriteStore = {
    async create(_ws, i) {
      for (const r of rows.values()) if (r.source === i.source && r.hash === i.fileHash) return { id: r.id, created: false };
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      rows.set(id, { id, source: i.source, status: i.status, counts: i.counts, pendingText: i.pendingText, hash: i.fileHash });
      return { id, created: true };
    },
    async get(_ws, id) {
      const r = rows.get(id);
      return r ? { id: r.id, source: r.source, status: r.status, counts: r.counts, pendingText: r.pendingText } : null;
    },
    async finish(_ws, id, r) {
      const row = rows.get(id);
      if (!row || row.status !== "needs_answer") return false;
      Object.assign(row, { status: r.status, counts: r.counts, pendingText: null });
      items.set(id, r.items);
      return true;
    },
  };
  return { store, rows, items };
}

async function importMail(file: Uint8Array) {
  const m = memoryStore();
  const s = await startImport(m.store, WS, MEMBER, "mbox", file);
  assert.ok(s.ok, JSON.stringify(s));
  const row = await m.store.get(WS, s.id);
  assert.ok(row);
  const q = questionView(row);
  assert.ok(q?.source === "mbox");
  const answer = await answerMailbox(m.store, WS, s.id, MEMBER, ["asha@example.com"]);
  return { q, pendingText: row.pendingText ?? "", answer, items: m.items.get(s.id) ?? [], counts: m.rows.get(s.id)?.counts };
}

// ---------- CR1-R6.1: a single .eml is a mailbox of one message ----------

test("a single .eml file imports as a mailbox of one mail", async () => {
  assert.equal(sniff(enc(EML)), "eml");
  assert.deepEqual(inspect("mbox", enc(EML)), { ok: true, sniffed: "eml" });
  const r = await importMail(enc(EML));
  assert.equal(r.q.kept, 1);
  assert.equal(r.q.skipped, 0);
  assert.deepEqual(r.q.addresses.map((a) => a.address), ["ravi@example.com"]);
  assert.deepEqual(r.answer, { ok: true, status: "processing" });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, "mail_thread");
  assert.equal(r.items[0].authorLabel, "ravi@example.com");
  assert.equal(r.items[0].occurredAt, "2024-03-25T10:00:00.000Z");
  assert.match(r.items[0].text, /^Subject: Chairs for the fair$/m);
  assert.match(r.items[0].text, /can you send a price for 20 chairs\?/);
  assert.equal((r.counts as { kept: number }).kept, 1);
});

test("an .eml with CRLF lines, folded headers, a UTF-8 byte order mark or a long Received chain is still one mail", () => {
  const folded = "Received: from mx.example.com\r\n\tby mail.example.com; Mon, 25 Mar 2024 10:00:00 +0000\r\nFrom: Ravi <ravi@example.com>\r\nSubject: A long\r\n subject line\r\n\r\nHello";
  assert.equal(sniff(enc(folded)), "eml");
  assert.equal(parseMailbox(enc(folded)).kept[0].subject, "A long subject line");
  assert.equal(sniff(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc(EML)])), "eml");
  const received = Array.from({ length: 200 }, (_, i) => `Received: from relay${i}.example.com by relay${i + 1}.example.com; Mon, 25 Mar 2024 10:00:00 +0000`).join("\n");
  const long = enc(`${received}\n${EML}`);
  assert.ok(long.length > 8192, "the header block runs past the sniffed head");
  assert.equal(sniff(long), "eml");
});

test("text that is not a mail is not taken for one, and an .eml is not a WhatsApp export", () => {
  const chat = "12/03/2024, 10:00 - Asha: Hi, price for 20 chairs?\n12/03/2024, 10:05 - Ravi: Rs 40,000";
  assert.equal(sniff(enc(chat)), "text");
  assert.equal(sniff(enc("Note: call Ravi\nabout the chairs")), "text", "one header-like line is not a mail");
  assert.equal(sniff(enc("Subject: chairs\n\nFrom: me")), "text", "one known header is not enough");
  assert.equal(sniff(enc(" From: ravi@example.com\nSubject: x\n\nHi")), "text", "a mail does not start with a continuation line");
  assert.equal(sniff(enc("From: ravi@example.com\nSubject: x\nnot a header line\n\nHi")), "text", "the header block must be headers only");
  const wa = inspect("whatsapp", enc(EML));
  assert.ok(!wa.ok && wa.code === "type_mismatch");
  assert.match(wa.reason, /The content of this file is a single mail, which is not a valid WhatsApp export\./);
  // The mbox "From " line still wins over the header check.
  assert.equal(sniff(enc(`From ravi@example.com Mon Mar 25 10:00:00 2024\n${EML}`)), "mbox");
});

// ---------- CR1-R6.2: windows-1252 bytes reach parseMailbox ----------

test("a windows-1252 \u00e9 (byte 0xE9) in a header and in the body survives the import", async () => {
  const file = bytes1252(EML_1252);
  assert.ok(file.includes(0xe9));
  assert.equal(sniff(file), "eml", "the mail is recognised although it is not valid UTF-8");
  const r = await importMail(file);
  assert.ok(!r.pendingText.includes("\uFFFD"), "no replacement characters in the kept text");
  assert.deepEqual(parseMailbox(r.pendingText), parseMailbox(file), "the kept text parses exactly as the raw bytes do");
  assert.equal(r.items.length, 1);
  const text = r.items[0].text;
  assert.match(text, /^From: Ren\u00e9e Sample <renee@example\.com>$/m);
  assert.match(text, /^Subject: Caf\u00e9 chairs for the fair$/m);
  assert.match(text, /the caf\u00e9 needs 20 chairs/);
  assert.ok(!text.includes("\uFFFD"));
});

test("a windows-1252 mbox is recognised as a mailbox, not refused as an unknown type", async () => {
  const mbox = bytes1252(`From renee@example.com Tue Mar 26 10:00:00 2024\n${EML_1252.replaceAll("\r\n", "\n")}`);
  assert.equal(sniff(mbox), "mbox");
  const r = await importMail(mbox);
  assert.equal(r.q.kept, 1);
  assert.match(r.items[0].text, /the caf\u00e9 needs 20 chairs/);
});

// ---------- CR1-R6.3: every refusal code has plain-words text ----------

test("every refusal code, heic_unsupported included, has plain-words text on /imports/new", () => {
  const routeCodes: ImportErrorCode[] = ["kind", "unreadable", "no_file", "grievance", "unavailable"];
  const all: ImportErrorCode[] = [...REFUSAL_CODES, ...routeCodes];
  assert.deepEqual([...all].sort(), Object.keys(IMPORT_ERRORS).sort(), "the map holds exactly the codes the route can send");
  for (const code of all) {
    const text = importErrorText(code);
    assert.ok(text && text.trim().length > 10, `${code} has text`);
    assert.match(text, /^[A-Z].*\.$/, `${code} is a plain sentence`);
    assert.ok(!/[!_]/.test(text), `${code} text has no exclamation mark and no code name`);
  }
  assert.match(importErrorText("heic_unsupported") ?? "", /HEIC photo/);
});

test("a HEIC photo sent as a mailbox is refused with a code that has text", async () => {
  const heic = Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);
  const r = await startImport(memoryStore().store, WS, MEMBER, "mbox", heic);
  assert.ok(!r.ok && r.code === "heic_unsupported");
  assert.ok(importErrorText(r.code));
});
