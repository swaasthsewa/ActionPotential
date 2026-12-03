// CR2-R9.3, CR2-P3 (W1-B2): the draft guard's number rule matches whole numbers after Indian digits are read as ASCII digits,
// accepts the business's own identifiers (Own_Identifiers), and otherwise fails closed with the same words. The property test
// generates numbers, source texts and digit scripts (seeded mulberry32, at least 100 runs, FAST_CHECK_SEED replays a run).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INDIAN_DIGIT_ZEROS,
  draftGuard,
  normaliseDigits,
  numberKey,
  numbersIn,
  numbersNotInSources,
  withoutOwnIdentifiers,
  type OwnNumbers,
} from "../../src/platform/ai-gateway/draft-guard.ts";
import { checkNumbers } from "../../src/modules/drafts/index.ts";
import { mulberry32 } from "./consent-fakes.ts";

const NONE: OwnNumbers = { phones: [], emails: [], gstins: [], skus: [] };
const src = (text: string) => [{ id: "fact:q", text }];

/** Writes ASCII digits in the script whose zero is `zero` (0x30 keeps ASCII). */
const inScript = (s: string, zero: number): string => s.replace(/\d/g, (d) => String.fromCodePoint(zero + Number(d)));

test("each of the nine Indian digit sets reads as ASCII digits", () => {
  assert.equal(INDIAN_DIGIT_ZEROS.length, 9);
  for (const zero of INDIAN_DIGIT_ZEROS) assert.equal(normaliseDigits(inScript("₹2,00,000 for 40", zero)), "₹2,00,000 for 40", zero.toString(16));
  assert.equal(normaliseDigits("१५०००"), "15000", "Devanagari");
  assert.equal(normaliseDigits("௧௨"), "12", "Tamil");
  assert.equal(normaliseDigits("abc ٣"), "abc ٣", "Arabic-Indic digits are not in the nine sets and stay as they are");
  assert.deepEqual(numbersIn("कीमत ₹१५,०००."), ["15,000"]);
});

test('"500" is not grounded inside "15000" or "1,500"; whole numbers and equal values are', () => {
  assert.deepEqual(numbersNotInSources("Only 500 left.", src("Quoted 15000 last week")), ["500"]);
  assert.deepEqual(numbersNotInSources("Only 500 left.", src("Quoted ₹1,500 last week")), ["500"]);
  assert.deepEqual(numbersNotInSources("Only 500 left.", src("Quoted 500, last week")), []);
  assert.deepEqual(numbersNotInSources("₹2,00,000 as quoted.", src("Quoted Rs 200000")), [], "grouping commas do not change the number");
  assert.deepEqual(numbersNotInSources("₹15,000 as quoted.", src("Quoted ₹15,000.00")), [], "a zero decimal part does not change the number");
  assert.deepEqual(numbersNotInSources("Version 1.2 is out.", src("Version 1.2.3")), ["1.2"]);
  assert.deepEqual(numbersNotInSources("₹१५,००० as quoted.", src("Quoted 15,000")), [], "Devanagari draft, ASCII source");
  assert.deepEqual(numbersNotInSources("₹15,000 as quoted.", src("कीमत १५,०००")), [], "ASCII draft, Devanagari source");
  assert.equal(numberKey("2,00,000"), "200000");
  assert.equal(numberKey("4.50"), "4.5");
  assert.equal(numberKey("12.03.2026"), "12.03.2026");
});

test("framing sources still never ground a number", () => {
  assert.deepEqual(numbersNotInSources("Call on 3 May.", [{ id: "context:now", text: "3 May" }, { id: "style:user", text: "3" }]), ["3"]);
});

test("Own_Identifiers: a phone by its last 10 digits, an email, a GSTIN and an SKU exactly; nothing else", () => {
  const own: OwnNumbers = { phones: ["+919999901030"], emails: ["sales2026@example.com"], gstins: ["27AAPFU0939F1ZV"], skus: ["DESK-40"] };
  for (const phone of ["+91 99999 01030", "+919999901030", "91 99999-01030", "099999 01030", "9999901030", "99999 01030"]) {
    assert.deepEqual(numbersNotInSources(`Call ${phone} today.`, [], own), [], phone);
  }
  assert.deepEqual(numbersNotInSources("Call +91 ९९९९९ ०१०३० today.", [], own), [], "Indian digits in the phone");
  assert.deepEqual(numbersNotInSources("Write to sales2026@example.com.", [], own), []);
  assert.deepEqual(numbersNotInSources("GSTIN 27AAPFU0939F1ZV, item DESK-40.", [], own), []);
  // Near misses stay ungrounded.
  assert.deepEqual(numbersNotInSources("Call 99999 01031.", [], own), ["99999", "01031"]);
  assert.deepEqual(numbersNotInSources("Call 199999 01030.", [], own), ["199999", "01030"], "a longer number is not the phone");
  assert.deepEqual(numbersNotInSources("Item DESK-401.", [], own), ["401"]);
  assert.deepEqual(numbersNotInSources("GSTIN 27AAPFU0939F1ZW.", [], own), ["27", "0939", "1"]);
  // An own identifier never hides a number next to it.
  assert.deepEqual(numbersNotInSources("Pay 4500 on 9999901030.", [], own), ["4500"]);
  assert.doesNotMatch(withoutOwnIdentifiers("x +91 99999 01030 y", own), /\d/);
});

test("checkNumbers and the guard keep the same fail-closed words; matched lists grounded numbers once", () => {
  const own: OwnNumbers = { ...NONE, phones: ["+919999901030"] };
  assert.deepEqual(checkNumbers("Call 9999901030 about 40 desks.", src("40 desks"), own), { ok: true, matched: ["9999901030", "40"], missing: [] });
  assert.deepEqual(checkNumbers("Only 500 left.", src("15000")), { ok: false, matched: [], missing: ["500"] });
  const guard = draftGuard<{ body: string; evidence_refs: string[] }>(120);
  assert.equal(guard({ body: "Only 500 left.", evidence_refs: ["fact:q"] }, { sources: src("Quoted 15000") }), 'draft states "500" which no confirmed fact contains');
  assert.equal(guard({ body: "Only ५०० left.", evidence_refs: ["fact:q"] }, { sources: src("Quoted 15000") }), 'draft states "500" which no confirmed fact contains', "Indian digits no longer slip past");
  assert.equal(guard({ body: "As quoted, 15000.", evidence_refs: ["fact:q"] }, { sources: src("Quoted 15000") }), null);
});

const RUNS = 300;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261203) >>> 0;
const SCRIPTS = [0x30, ...INDIAN_DIGIT_ZEROS];

/** A number as an Indian business writes it: plain, with Indian grouping, or with a ".00" tail. */
function written(n: number, rnd: () => number): string {
  const s = String(n);
  const r = rnd();
  if (r < 0.4 || s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return r < 0.8 ? `${rest},${last3}` : `${s}.00`;
}

test(`CR2-P3: a number passes iff it occurs as a whole number in the sources or the Own_Identifiers (${RUNS} runs, seed ${seed})`, () => {
  const rnd = mulberry32(seed);
  const int = (n: number) => Math.floor(rnd() * n);
  let passed = 0;
  let failed = 0;
  for (let run = 0; run < RUNS; run++) {
    const where = `seed ${seed}, run ${run}`;
    const sourceNums = Array.from({ length: 1 + int(4) }, () => 1 + int(200000));
    const ownPhone = `+9199999${String(int(100000)).padStart(5, "0")}`;
    // The draft's number: one of the sources', a part or extension of one (never grounded), the own phone, or a fresh one.
    const pickKind = int(5);
    const base = sourceNums[int(sourceNums.length)];
    let n: string;
    let grounded: boolean;
    if (pickKind === 0) {
      n = written(base, rnd);
      grounded = true;
    } else if (pickKind === 1 && String(base).length > 1) {
      n = String(base).slice(1);
      grounded = sourceNums.some((x) => String(x) === String(Number(n)) && !/^0/.test(n));
    } else if (pickKind === 2) {
      n = `${base}${int(10)}`;
      grounded = sourceNums.includes(Number(n));
    } else if (pickKind === 3) {
      n = ownPhone.slice(3).replace(/^(\d{5})/, "$1 ");
      grounded = true;
    } else {
      const fresh = 1 + int(200000);
      n = written(fresh, rnd);
      grounded = sourceNums.includes(fresh);
    }
    const sources = [{ id: "fact:q", text: `Quoted ${sourceNums.map((x) => `₹${written(x, rnd)}`).join(" and ")} on the call` }];
    const own: OwnNumbers = { ...NONE, phones: [ownPhone] };
    const draftScript = SCRIPTS[int(SCRIPTS.length)];
    const sourceScript = SCRIPTS[int(SCRIPTS.length)];
    const body = inScript(`As discussed, ${n} it is.`, draftScript);
    const shownSources = sources.map((s) => ({ ...s, text: inScript(s.text, sourceScript) }));
    const missing = numbersNotInSources(body, shownSources, own);
    const ok = missing.length === 0;
    assert.equal(ok, grounded, `${where}: draft "${body}" against "${shownSources[0].text}" with own ${ownPhone}: missing ${JSON.stringify(missing)}`);
    if (ok) passed++;
    else failed++;
  }
  assert.ok(passed > 20 && failed > 20, `both sides were reached: ${passed} passed, ${failed} failed, seed ${seed}`);
});
