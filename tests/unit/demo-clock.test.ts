// Time travel rules (CR-02 W2-K4): CR2-R31.1, CR2-P11 (the Postgres half is tests/unit/demo-clock-pg.test.ts). The pills'
// words, the bound, the fixed refusal words, the sentence after a press and the back path that can never leave the site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clockBackPath, clockNotice, clockSentence, DEMO_CLOCK_FAILED, DEMO_CLOCK_LABELS, DEMO_CLOCK_MOVES, DEMO_CLOCK_WORDS, MAX_DEMO_OFFSET_DAYS, planClockMove,
} from "../../src/modules/demo/clock.ts";

test("the judge bar offers +14 days, +30 days and Reset, in that order", () => {
  assert.deepEqual(DEMO_CLOCK_MOVES.map((m) => DEMO_CLOCK_LABELS[m]), ["+14 days", "+30 days", "Reset"]);
});

test("a move adds 14 or 30 days, Reset goes to 0, and nothing goes past the bound", () => {
  assert.equal(MAX_DEMO_OFFSET_DAYS, 120);
  assert.deepEqual(planClockMove(0, "plus_14"), { ok: true, offset: 14 });
  assert.deepEqual(planClockMove(14, "plus_30"), { ok: true, offset: 44 });
  assert.deepEqual(planClockMove(90, "plus_30"), { ok: true, offset: 120 });
  assert.deepEqual(planClockMove(91, "plus_30"), { ok: false, code: "too_far" });
  assert.deepEqual(planClockMove(107, "plus_14"), { ok: false, code: "too_far" });
  assert.deepEqual(planClockMove(120, "reset"), { ok: true, offset: 0 });
  assert.deepEqual(planClockMove(-5, "reset"), { ok: true, offset: 0 });
  assert.deepEqual(planClockMove(-20, "plus_14"), { ok: false, code: "too_far" }, "a stored offset below 0 only resets");
  assert.deepEqual(planClockMove(Number.NaN, "plus_14"), { ok: true, offset: 14 });
  for (const bad of ["plus_7", "PLUS_14", "", null, undefined, 14, { move: "plus_14" }]) assert.deepEqual(planClockMove(0, bad), { ok: false, code: "unknown" }, String(bad));
  // Every reachable offset from 0 stays within 0 and the bound.
  const seen = new Set<number>([0]);
  for (let round = 0; round < 12; round++) {
    for (const from of [...seen]) {
      for (const m of DEMO_CLOCK_MOVES) {
        const p = planClockMove(from, m);
        if (p.ok) seen.add(p.offset);
      }
    }
  }
  for (const n of seen) assert.ok(n >= 0 && n <= MAX_DEMO_OFFSET_DAYS, String(n));
});

test("the refusals and the sentences are fixed words; nothing from the URL is shown", () => {
  assert.match(DEMO_CLOCK_WORDS.not_demo, /^Time travel works only in a demo copy\. Nothing was changed\./);
  assert.match(DEMO_CLOCK_WORDS.too_far, /at most 120 days ahead/);
  assert.equal(clockSentence(0), "The demo clock is at today.");
  assert.equal(clockSentence(1), "The demo clock is 1 day ahead.");
  assert.equal(clockSentence(44), "The demo clock is 44 days ahead.");
  assert.deepEqual(clockNotice("14", null), { tone: "done", text: "The demo clock is 14 days ahead." });
  assert.deepEqual(clockNotice("0", null), { tone: "done", text: "The demo clock is at today." });
  assert.deepEqual(clockNotice(null, "too_far"), { tone: "error", text: DEMO_CLOCK_WORDS.too_far });
  assert.deepEqual(clockNotice("14", "failed"), { tone: "error", text: DEMO_CLOCK_FAILED });
  for (const [c, e] of [["999", null], ["-3", null], ["14 days", null], [null, "Your account is locked"], [null, "toString"], [null, null]] as const) {
    assert.equal(clockNotice(c, e), null, `${c} ${e}`);
  }
  for (const words of [...Object.values(DEMO_CLOCK_WORDS), DEMO_CLOCK_FAILED]) assert.ok(!words.includes("!"), words);
});

test("the route goes back only to a plain same-site path", () => {
  assert.equal(clockBackPath("/revival"), "/revival");
  assert.equal(clockBackPath("/people/0190a4c2-1d2e-7f00-8000-000000000001"), "/people/0190a4c2-1d2e-7f00-8000-000000000001");
  assert.equal(clockBackPath("/"), "/");
  for (const bad of ["//evil.example.com", "https://evil.example.com", "/\\evil", "/a?b=1", "/a#x", "revival", "", null, 7, `/${"a".repeat(300)}`, "/a b"]) {
    assert.equal(clockBackPath(bad), "/", String(bad));
  }
});

test("the route refuses outside a demo copy with the fixed words, and writes only through setDemoClockOffset", () => {
  const route = readFileSync("app/api/demo/clock/route.ts", "utf8");
  assert.match(route, /crossSite\(req\)/);
  assert.match(route, /requireSession\(\)/);
  assert.match(route, /DEMO_CLOCK_WORDS\.not_demo, 403/);
  assert.match(route, /setDemoClockOffset\(/);
  assert.doesNotMatch(route, /UPDATE workspaces|tx\.query/, "no SQL in the route");
  const pg = readFileSync("src/modules/demo/clock-pg.ts", "utf8");
  assert.equal(pg.match(/UPDATE workspaces SET clock_offset_days/g)?.length, 1, "one update, in the one named function");
  assert.match(pg, /set_config\(\$1, \$2, true\)/, "the transaction-local setting the 0045 trigger allows");
});
