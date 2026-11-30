// WhatsApp_Parser unit tests per format variant. AC-R5.1, AC-R5.2, AC-R5.3a, AC-R5.6.
// All names and numbers are invented (reserved fictional ranges).
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { MAX_TXT_BYTES, parse } from "../../src/modules/import-whatsapp/index.ts";

const enc = (s: string) => new TextEncoder().encode(s);

test("Android 24-hour, day-first, multi-line, system and placeholder lines", () => {
  const r = parse(
    [
      "25/03/2024, 14:05 - Messages and calls are end-to-end encrypted. Learn more: info",
      "25/03/2024, 14:06 - Asha Test: Namaste, price kya hai?",
      "second line of the same message",
      "",
      "after a blank line",
      "25/03/2024, 14:07 - Ravi Sample: <Media omitted>",
      "25/03/2024, 14:08 - Ravi Sample: This message was deleted",
      "26/03/2024, 09:00 - Ravi Sample changed their phone number to a new number.",
    ].join("\n"),
  );
  assert.equal(r.unparsed.length, 0);
  assert.deepEqual(r.messages.map((m) => m.kind), ["system", "text", "media", "deleted", "system"]);
  assert.equal(r.messages[1].sender, "Asha Test");
  assert.equal(r.messages[1].text, "Namaste, price kya hai?\nsecond line of the same message\n\nafter a blank line");
  assert.equal(r.messages[1].at, "2024-03-25T14:06:00");
  assert.equal(r.messages[0].sender, null);
  assert.equal(r.dateOrder.status, "resolved");
  assert.equal(r.dateOrder.order, "dayFirst");
});

test("Android 12-hour with am/pm and two-digit year", () => {
  const r = parse("13/03/24, 12:05 am - Asha Test: late\n13/03/24, 12:10 pm - Asha Test: noon\n13/03/24, 2:05 pm - Ravi Sample: later");
  assert.deepEqual(r.messages.map((m) => m.at), ["2024-03-13T00:05:00", "2024-03-13T12:10:00", "2024-03-13T14:05:00"]);
});

test("iPhone bracket format with seconds, direction marks and narrow no-break space", () => {
  const r = parse(
    "\u200E[3/25/24, 2:05:09\u202FPM] Asha Test: hello\n\u200E[3/25/24, 2:06:10\u202FPM] Ravi Sample: \u200Eimage omitted\n[3/25/24, 2:07:00\u202FPM] Ravi Sample: ok",
  );
  assert.equal(r.unparsed.length, 0);
  assert.equal(r.messages.length, 3);
  assert.equal(r.messages[0].at, "2024-03-25T14:05:09");
  assert.equal(r.messages[1].kind, "media");
  assert.equal(r.dateOrder.order, "monthFirst");
});

test("date order: day-first forced by a day above 12", () => {
  const r = parse("05/04/2024, 10:00 - A Test: x\n17/04/2024, 10:00 - B Test: y");
  assert.equal(r.dateOrder.order, "dayFirst");
  assert.equal(r.messages[0].at, "2024-04-05T10:00:00");
});

test("date order: month-first chosen when only it keeps the sequence non-decreasing", () => {
  const r = parse("04/05/2024, 10:00 - A Test: x\n04/20/2024, 10:00 - B Test: y\n05/01/2024, 09:00 - A Test: z");
  assert.equal(r.dateOrder.order, "monthFirst");
});

test("date order: sequence decides when both orders are valid", () => {
  const r = parse("02/01/2024, 10:00 - A Test: x\n05/01/2024, 10:00 - B Test: y\n03/02/2024, 10:00 - A Test: z");
  assert.equal(r.dateOrder.order, "dayFirst");
  assert.equal(r.messages[2].at, "2024-02-03T10:00:00");
});

test("date order: both possible is reported, at is null, and a chosen order fills it in", () => {
  const text = "01/02/2024, 10:00 - A Test: x\n02/02/2024, 11:00 - B Test: y";
  const r = parse(text);
  assert.equal(r.dateOrder.status, "ambiguous");
  assert.deepEqual(r.dateOrder.possible, ["dayFirst", "monthFirst"]);
  assert.equal(r.messages[0].at, null);
  const r2 = parse(text, { dateOrder: "dayFirst" });
  assert.equal(r2.messages[0].at, "2024-02-01T10:00:00");
});

test("a header with an impossible date or time is unparsed, not a message", () => {
  const r = parse("31/02/2024, 10:00 - A Test: x\n12/03/2024, 25:00 - A Test: y\n12/03/2024, 10:00 - A Test: ok");
  assert.equal(r.messages.length, 1);
  assert.equal(r.unparsed.length, 2);
});

test("text before the first header is unparsed with its line number", () => {
  const r = parse("garbage\n\n12/03/2024, 10:00 - A Test: ok");
  assert.deepEqual(r.unparsed, [{ line: 1, text: "garbage" }]);
  assert.equal(r.messages.length, 1);
});

test("right-to-left, Devanagari and Hinglish text survive intact", () => {
  const lines = ["مرحبا، كيف حالك؟", "नमस्ते, कीमत क्या है?", "bhai kal call karna, price bhej dena"];
  const text = lines.map((t, i) => `12/03/2024, 10:0${i} - A Test: ${t}`).join("\n");
  assert.deepEqual(parse(text).messages.map((m) => m.text), lines);
});

test("CRLF line endings and a BOM are handled", () => {
  const r = parse(enc("\uFEFF12/03/2024, 10:00 - A Test: a\r\n12/03/2024, 10:01 - B Test: b\r\n"));
  assert.deepEqual(r.messages.map((m) => m.text), ["a", "b"]);
});

test("a colon without a following space does not make a sender", () => {
  const r = parse("12/03/2024, 10:00 - Meeting at 5:30 tomorrow");
  assert.equal(r.messages[0].sender, null);
  assert.equal(r.messages[0].kind, "system");
});

// ----- zip -----

function crc32(b: Uint8Array): number {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function zip(files: { name: string; data: Uint8Array; deflate?: boolean; encrypted?: boolean }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc(f.name);
    const body = f.deflate ? new Uint8Array(deflateRawSync(f.data)) : f.data;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(8, f.deflate ? 8 : 0, true);
    lh.setUint32(14, crc32(f.data), true);
    lh.setUint32(18, body.length, true);
    lh.setUint32(22, f.data.length, true);
    lh.setUint16(26, name.length, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(8, f.encrypted ? 1 : 0, true);
    ch.setUint16(10, f.deflate ? 8 : 0, true);
    ch.setUint32(16, crc32(f.data), true);
    ch.setUint32(20, body.length, true);
    ch.setUint32(24, f.data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    parts.push(new Uint8Array(lh.buffer), name, body);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const CHAT = "12/03/2024, 10:00 - A Test: from the zip";

test("zip with a deflated .txt: reads the text and ignores media", () => {
  const z = zip([
    { name: "IMG-0001.jpg", data: new Uint8Array([1, 2, 3, 4]) },
    { name: "WhatsApp Chat with A Test.txt", data: enc(CHAT), deflate: true },
  ]);
  const r = parse(z);
  assert.equal(r.issue, null);
  assert.equal(r.messages[0].text, "from the zip");
});

test("zip with a stored _chat.txt (iPhone name)", () => {
  const r = parse(zip([{ name: "_chat.txt", data: enc(CHAT) }]));
  assert.equal(r.messages.length, 1);
});

test("zip without a .txt reports zip_no_txt; a damaged zip reports zip_unreadable; neither throws", () => {
  assert.equal(parse(zip([{ name: "a.jpg", data: enc("x") }])).issue, "zip_no_txt");
  const bad = zip([{ name: "_chat.txt", data: enc(CHAT), deflate: true }]);
  assert.equal(parse(bad.subarray(0, bad.length - 10)).issue, "zip_unreadable");
  assert.equal(parse(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])).issue, "zip_unreadable");
});

test("empty input and invalid UTF-8 return empty or partial results without throwing", () => {
  assert.equal(parse("").messages.length, 0);
  assert.equal(parse(new Uint8Array([0xff, 0xfe, 0xe0, 0x80])).messages.length, 0);
});

test("an encrypted zip entry reports zip_unreadable instead of garbage", () => {
  const r = parse(zip([{ name: "_chat.txt", data: enc(CHAT), encrypted: true }]));
  assert.equal(r.issue, "zip_unreadable");
  assert.equal(r.messages.length, 0);
});

test("one out-of-order line does not make a file with a day above 12 ambiguous", () => {
  const r = parse(enc([
    "13/03/2024, 10:00 - A: one",
    "14/03/2024, 09:00 - A: two",
    "13/03/2024, 11:00 - A: three",
  ].join("\n")));
  assert.equal(r.dateOrder.status, "resolved");
  assert.equal(r.dateOrder.order, "dayFirst");
  assert.equal(r.messages.length, 3);
  assert.equal(r.messages[0].at, "2024-03-13T10:00:00");
});

test("possible lists only orders whose dates are valid", () => {
  const r = parse(enc("13/03/2024, 10:00 - A: one\n05/03/2024, 09:00 - A: two"));
  assert.deepEqual(r.dateOrder.possible, ["dayFirst"]);
  const none = parse(enc("13/13/2024, 10:00 - A: one"));
  assert.deepEqual(none.dateOrder.possible, []);
});

test("a caller date order that is not dayFirst or monthFirst is ignored and flagged", () => {
  const chat = "01/02/2024, 10:00 - A: x\n03/02/2024, 10:01 - A: y";
  const r = parse(chat, { dateOrder: "yearFirst" as never });
  assert.equal(r.issue, "invalid_date_order");
  assert.equal(r.dateOrder.status, "ambiguous");
  assert.equal(r.messages.length, 2);
  assert.equal(parse(chat, { dateOrder: "dayFirst" }).issue, null);
});

test("an internal failure reports internal_error, not an empty file", () => {
  const boom = new Proxy(new Uint8Array(4), {
    get(t, k) {
      if (k === "length") throw new Error("boom");
      return Reflect.get(t, k);
    },
  });
  const r = parse(boom);
  assert.equal(r.issue, "internal_error");
  assert.equal(r.messages.length, 0);
  assert.equal(parse("").issue, null);
});

test("dates that fit neither order report a reason", () => {
  const r = parse("13/01/2024, 10:00 - A: x\n01/13/2024, 10:01 - A: y");
  assert.equal(r.dateOrder.status, "ambiguous");
  assert.deepEqual(r.dateOrder.possible, []);
  assert.equal(r.dateOrder.reason, "no_order_fits");
  assert.equal(parse("01/02/2024, 10:00 - A: x").dateOrder.reason, null);
});

test("plain text over 50 MB is refused with the limit stated, at the boundary", () => {
  const line = "01/02/2024, 10:00 - A: ";
  const big = new Uint8Array(MAX_TXT_BYTES + 1).fill(0x61);
  const r = parse(big);
  assert.equal(r.issue, "too_large");
  assert.match(r.refusal ?? "", /50 MB/);
  assert.equal(r.messages.length, 0);
  const ok = parse(new TextEncoder().encode(line + "x"));
  assert.equal(ok.issue, null);
  assert.equal(ok.refusal, null);
  assert.equal(parse(new Uint8Array(MAX_TXT_BYTES).fill(0x61)).issue, null);
});
