// Property 2 (AC-P2): the WhatsApp parser is total and round-trips.
// Validates AC-R5.2, AC-R5.6, AC-R5.14. Seeded PRNG; FAST_CHECK_SEED replays a run (the seed is in every failure message).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, type DateOrder, type MessageKind } from "../../src/modules/import-whatsapp/index.ts";
import { mulberry32 } from "./consent-fakes.ts";

const ITERATIONS = 150;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261205) >>> 0;

// ---------- (a) arbitrary bytes never throw ----------

const FRAGMENTS = [
  "12/03/2024, 10:00 - ", "[3/25/24, 2:05:09 PM] ", " - ", ": ", "\n", "\r\n", "\u200E", "<Media omitted>", "نص", "नमस्ते",
  "31/02/2024, ", "99:99", "[", "]", "PK\u0003\u0004", "PK\u0005\u0006",
];

function arbitraryBytes(rnd: () => number): Uint8Array {
  const int = (k: number) => Math.floor(rnd() * k);
  const mode = int(4);
  if (mode === 0) return Uint8Array.from({ length: int(400) }, () => int(256));
  if (mode === 1) {
    const s = Array.from({ length: int(30) }, () => FRAGMENTS[int(FRAGMENTS.length)]).join("");
    return new TextEncoder().encode(s);
  }
  if (mode === 2) {
    // valid text cut in the middle of a multi-byte character
    const full = new TextEncoder().encode("12/03/2024, 10:00 - A Test: नमस्ते مرحبا\n12/03/2024, 10:01 - B Test: ok");
    return full.subarray(0, int(full.length + 1));
  }
  // zip signature followed by noise, sometimes with an end-of-directory marker
  const noise = Array.from({ length: int(120) }, () => int(256));
  const tail = rnd() < 0.5 ? [0x50, 0x4b, 0x05, 0x06, ...Array.from({ length: 18 }, () => int(256))] : [];
  return Uint8Array.from([0x50, 0x4b, 0x03, 0x04, ...noise, ...tail]);
}

test(`parse never throws on arbitrary bytes (${ITERATIONS} iterations, seed ${seed})`, () => {
  for (let i = 0; i < ITERATIONS; i++) {
    const rnd = mulberry32(seed + i);
    const bytes = arbitraryBytes(rnd);
    const where = `seed ${seed}, iteration ${i}`;
    let r;
    try {
      r = parse(bytes);
    } catch (e) {
      assert.fail(`parse threw: ${String(e)}; ${where}`);
    }
    assert.ok(Array.isArray(r.messages) && Array.isArray(r.unparsed), `shape; ${where}`);
    assert.ok(["resolved", "ambiguous", "none"].includes(r.dateOrder.status), `date order shape; ${where}`);
    for (const m of r.messages) assert.ok(typeof m.text === "string" && ["text", "system", "media", "deleted"].includes(m.kind), where);
  }
});

// ---------- (b) generated chats round-trip in every format variant ----------

interface ChatMessage {
  sender: string | null;
  kind: MessageKind;
  /** Text as it appears in the file (placeholders included). */
  text: string;
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

interface Variant {
  platform: "android" | "iphone";
  twelveHour: boolean;
  order: DateOrder;
  shortYear: boolean;
  padDate: boolean;
  marks: boolean;
}

// Reserved fictional data only: Ofcom drama phone range, example.* style names.
const SENDERS = ["Asha Test", "Ravi Sample", "+44 7700 900123", "مريم اختبار", "मीरा नमूना", "Sam Example"];
const PHRASES = [
  "hello, kya haal hai?", "price bhej dena bhai", "ok done", "नमस्ते, कीमत क्या है?", "مرحبا، كيف حالك؟",
  "see you at 5:30 tomorrow", "link: https://example.com/a", "Rs 25,000 final", "kal call karte hain", "😀 thanks",
  "name: value", "[note] check later", "- dash first",
];
const SYSTEM = [
  "Messages and calls are end-to-end encrypted. Learn more: tap here", "Asha Test joined using this group's invite link",
  "Ravi Sample left", "Sam Example changed their phone number to a new number.", "You were added",
];

function randomChat(rnd: () => number, v: Variant): ChatMessage[] {
  const int = (k: number) => Math.floor(rnd() * k);
  const pick = <T,>(xs: T[]) => xs[int(xs.length)];
  const n = 1 + int(14);
  let y = 2023 + int(2);
  let mo = 1 + int(12);
  let d = 1 + int(28);
  let h = int(24);
  let mi = int(60);
  const out: ChatMessage[] = [];
  for (let i = 0; i < n; i++) {
    // advance by 0 to 3 days or some minutes, keeping the sequence non-decreasing
    if (rnd() < 0.4) {
      d += int(4);
      if (d > 28) {
        d = 1;
        mo += 1;
        if (mo > 12) {
          mo = 1;
          y += 1;
        }
      }
      h = int(24);
      mi = int(60);
    } else {
      mi += 1 + int(30);
      if (mi > 59) {
        mi -= 60;
        h += 1;
      }
      if (h > 23) {
        h = 23;
        mi = 59;
      }
    }
    const r = rnd();
    const kind: MessageKind = r < 0.08 ? "system" : r < 0.16 ? "media" : r < 0.24 ? "deleted" : "text";
    let sender: string | null = kind === "system" ? null : pick(SENDERS);
    let text: string;
    if (kind === "system") text = pick(SYSTEM);
    else if (kind === "media") text = v.platform === "android" ? "<Media omitted>" : pick(["image omitted", "audio omitted", "sticker omitted"]);
    else if (kind === "deleted") text = pick(["This message was deleted", "You deleted this message"]);
    else {
      const lines = Array.from({ length: 1 + int(3) }, () => pick(PHRASES));
      if (lines.length > 1 && rnd() < 0.3) lines.splice(1, 0, "");
      text = lines.join("\n");
    }
    out.push({ sender, kind, text, y, mo, d, h, mi, s: v.platform === "iphone" ? int(60) : 0 });
    sender = null;
  }
  return out;
}

function render(chat: ChatMessage[], v: Variant): string {
  const nl = "\n";
  return chat
    .map((m) => {
      const a = v.order === "dayFirst" ? m.d : m.mo;
      const b = v.order === "dayFirst" ? m.mo : m.d;
      const p = (n: number) => (v.padDate ? String(n).padStart(2, "0") : String(n));
      const year = v.shortYear ? String(m.y % 100).padStart(2, "0") : String(m.y);
      const date = `${p(a)}/${p(b)}/${year}`;
      const mm = String(m.mi).padStart(2, "0");
      const ss = String(m.s).padStart(2, "0");
      let time: string;
      if (v.twelveHour) {
        const h12 = m.h % 12 === 0 ? 12 : m.h % 12;
        const ap = v.platform === "android" ? (m.h < 12 ? "am" : "pm") : m.h < 12 ? "AM" : "PM";
        time = `${h12}:${mm}${v.platform === "iphone" ? ":" + ss : ""}${v.platform === "iphone" ? "\u202F" : " "}${ap}`;
      } else {
        time = `${String(m.h).padStart(2, "0")}:${mm}${v.platform === "iphone" ? ":" + ss : ""}`;
      }
      const body = m.sender === null ? m.text : `${m.sender}: ${m.text}`;
      const mark = v.marks ? "\u200E" : "";
      return v.platform === "android" ? `${mark}${date}, ${time} - ${body}` : `${mark}[${date}, ${time}] ${body}`;
    })
    .join(nl);
}

const iso = (m: ChatMessage) =>
  `${String(m.y).padStart(4, "0")}-${String(m.mo).padStart(2, "0")}-${String(m.d).padStart(2, "0")}T${String(m.h).padStart(2, "0")}:${String(m.mi).padStart(2, "0")}:${String(m.s).padStart(2, "0")}`;

function randomVariant(rnd: () => number): Variant {
  const f = () => rnd() < 0.5;
  return {
    platform: f() ? "android" : "iphone",
    twelveHour: f(),
    order: f() ? "dayFirst" : "monthFirst",
    shortYear: f(),
    padDate: f(),
    marks: f(),
  };
}

test(`rendered chats parse back to the original messages in order (${ITERATIONS} iterations, seed ${seed})`, () => {
  const seen = new Set<string>();
  for (let i = 0; i < ITERATIONS; i++) {
    const rnd = mulberry32(seed + 100000 + i);
    const v = randomVariant(rnd);
    seen.add(JSON.stringify([v.platform, v.twelveHour, v.order]));
    const chat = randomChat(rnd, v);
    const where = `seed ${seed}, iteration ${i}, variant ${JSON.stringify(v)}`;
    const text = render(chat, v);
    let r = parse(text);
    assert.equal(r.unparsed.length, 0, `unparsed lines ${JSON.stringify(r.unparsed)}; ${where}`);
    if (r.dateOrder.status === "ambiguous") {
      assert.ok(r.dateOrder.possible.includes(v.order), `true order not offered; ${where}`);
      assert.ok(r.messages.every((m) => m.at === null), where);
      r = parse(text, { dateOrder: v.order });
    } else {
      assert.equal(r.dateOrder.order, v.order, `wrong date order; ${where}`);
    }
    assert.deepEqual(
      r.messages.map((m) => [m.sender, m.kind, m.text, m.at]),
      chat.map((m) => [m.sender, m.kind, m.text, iso(m)]),
      where,
    );
    // the same text as bytes gives the same messages
    assert.deepEqual(parse(new TextEncoder().encode(text), { dateOrder: v.order }).messages, r.messages, where);
  }
  assert.equal(seen.size, 8, "all platform, clock and date-order variants were generated");
});
