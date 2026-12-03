// The CSV writer (CR-02 W2-H3; CR2-R28.1, CR2-P10): RFC 4180 quoting, CRLF records, a UTF-8 byte order mark, and the formula
// prefix. CR2-P10 property: for generated cells (at least 100 runs, seed from FAST_CHECK_SEED and printed on failure), the file
// parses back by RFC 4180 to the same table, and no parsed cell starts with =, +, -, @, a tab or a carriage return unless it is
// the single-quote-prefixed form of a cell that did.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOM, csvLine, FORMULA_STARTS, quoteField, safeCell, toCsv } from "../../src/views/export-csv.ts";
import { mulberry32 } from "./consent-fakes.ts";

/** A strict RFC 4180 reader for the test: records end in CRLF; quoted fields may hold commas, quotes (doubled), CR and LF. */
function parseCsv(text: string): string[][] {
  assert.ok(text.startsWith(BOM), "the file starts with the UTF-8 byte order mark");
  const s = text.slice(BOM.length);
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  while (i < s.length) {
    let field = "";
    if (s[i] === '"') {
      i++;
      for (;;) {
        assert.ok(i < s.length, "an unterminated quoted field");
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += s[i];
        i++;
      }
    } else {
      while (i < s.length && s[i] !== "," && s[i] !== "\r") {
        assert.notEqual(s[i], "\n", "a bare LF outside quotes");
        assert.notEqual(s[i], '"', "a quote inside an unquoted field");
        field += s[i];
        i++;
      }
    }
    row.push(field);
    if (s[i] === ",") {
      i++;
      continue;
    }
    assert.equal(s.slice(i, i + 2), "\r\n", "each record ends with CRLF");
    i += 2;
    rows.push(row);
    row = [];
  }
  return rows;
}

test("RFC 4180 quoting, CRLF, BOM and the formula prefix", () => {
  assert.equal(quoteField("plain"), "plain");
  assert.equal(quoteField('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(quoteField("two\nlines"), '"two\nlines"');
  assert.equal(safeCell("=SUM(A1:A9)"), "'=SUM(A1:A9)");
  assert.equal(safeCell("+91 99999 01234"), "'+91 99999 01234");
  assert.equal(safeCell("-5"), "'-5");
  assert.equal(safeCell("@cmd"), "'@cmd");
  assert.equal(safeCell("\tx"), "'\tx");
  assert.equal(safeCell("\rx"), "'\rx");
  assert.equal(safeCell("a=b"), "a=b");
  assert.equal(safeCell(null), "");
  assert.equal(safeCell(true), "yes");
  assert.equal(safeCell(12), "12");
  assert.equal(csvLine(["=1+1", "Rao, Asha", "₹88,000"]), "'=1+1,\"Rao, Asha\",\"₹88,000\"");
  assert.equal(csvLine(["\rcell"]), "\"'\rcell\"");
  const file = toCsv(["Name", "Phone"], [["Asha", "+91 99999 01234"], ["Ravi"]]);
  assert.equal(file, `${BOM}Name,Phone\r\nAsha,'+91 99999 01234\r\nRavi,\r\n`);
  assert.deepEqual(parseCsv(file), [["Name", "Phone"], ["Asha", "'+91 99999 01234"], ["Ravi", ""]]);
});

const RUNS = 200;
const seed = Number(process.env.FAST_CHECK_SEED ?? 20261210) >>> 0;
// Characters that matter to CSV and to spreadsheets, plus Indian scripts and the rupee sign.
const ALPHABET = ["=", "+", "-", "@", "\t", "\r", "\n", '"', ",", "'", " ", "a", "Z", "0", "9", "₹", "अ", "த", ";", "|", "(", ")", "\u00a0", "\uFEFF"];

test(`CR2-P10: no exported cell starts with =, +, -, @, tab or carriage return unescaped (${RUNS} runs, seed ${seed})`, () => {
  const rnd = mulberry32(seed);
  const cell = (): string => {
    const n = Math.floor(rnd() * 8);
    let s = "";
    for (let i = 0; i < n; i++) s += ALPHABET[Math.floor(rnd() * ALPHABET.length)];
    return s;
  };
  for (let run = 0; run < RUNS; run++) {
    const width = 1 + Math.floor(rnd() * 5);
    const header = Array.from({ length: width }, () => cell());
    const rows = Array.from({ length: Math.floor(rnd() * 6) }, () => Array.from({ length: width }, () => cell()));
    const why = `seed ${seed}, run ${run}; replay with FAST_CHECK_SEED=${seed}`;
    const parsed = parseCsv(toCsv(header, rows));
    assert.equal(parsed.length, rows.length + 1, why);
    [header, ...rows].forEach((r, ri) =>
      r.forEach((original, ci) => {
        const out = parsed[ri]?.[ci] ?? "";
        const dangerous = original.length > 0 && FORMULA_STARTS.includes(original[0] ?? "");
        // The cell round-trips, prefixed with a single quote exactly when it started with a formula character.
        assert.equal(out, dangerous ? `'${original}` : original, why);
        assert.ok(!(out.length > 0 && FORMULA_STARTS.includes(out[0] ?? "")), `cell ${JSON.stringify(out)} starts unescaped (${why})`);
      }),
    );
  }
});
