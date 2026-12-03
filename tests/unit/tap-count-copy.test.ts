// One tap count in all copy (CR-02 W1-K1): CR2-R17.1, AC-R3.7a, AC-R3.7b. The capture screen counts the taps from the camera to
// "Saved" (tapsToSaved in src/views/expo-consent.ts): the shutter and the tag, plus the age answer at a college fair. Every page
// that states a tap count says those numbers, in the same words, and no other count is written by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tapsToSaved } from "../../src/views/expo-consent.ts";
import { FEATURE_AREAS, TAP_COUNT_WORDS, TAPS_TO_SAVED, TAPS_TO_SAVED_AT_FAIR, WORKFLOWS, featuresView, howItWorksView } from "../../src/views/marketing.ts";
import { showcaseHomeView, SAMPLE_DATA } from "../../src/views/showcase.ts";
import { checkText } from "../../scripts/check-copy.ts";

const ROOT = join(import.meta.dirname, "..", "..");
// Written out here, not imported, so a change in either place is caught.
const WORDS: Record<number, string> = { 1: "one", 2: "two", 3: "three" };
const expected = `${WORDS[tapsToSaved(false)]} taps, ${WORDS[tapsToSaved(true)]} at a college fair`;

test("the copy's numbers are the capture screen's: two taps, three at a college fair, at most three", () => {
  assert.equal(TAPS_TO_SAVED, tapsToSaved(false));
  assert.equal(TAPS_TO_SAVED_AT_FAIR, tapsToSaved(true));
  assert.ok(TAPS_TO_SAVED_AT_FAIR <= 3, "CR2-R17.1: at most three");
  assert.equal(TAP_COUNT_WORDS, expected);
  assert.equal(TAP_COUNT_WORDS, "two taps, three at a college fair");
  assert.deepEqual(checkText("src/views/marketing.ts", TAP_COUNT_WORDS), []);
});

test("/how-it-works, /features and the showcase state the same count", () => {
  const booth = howItWorksView(false).find((w) => w.id === "booth")?.steps.find((s) => s.title === "Poster QR or Expo capture");
  assert.ok(booth?.body.includes(expected), booth?.body);
  const expo = featuresView(false).find((f) => f.id === "expo");
  assert.ok(expo?.does[0].includes(expected), expo?.does[0]);
  assert.match(expo?.does[0] ?? "", /agreement answer is optional and not counted/);
  for (const mode of ["visitor", "copy"] as const) {
    const card = showcaseHomeView(SAMPLE_DATA, { mode, demoEnabled: true }).cycle.cards.find((c) => c.title === "Consent chain and Expo");
    assert.ok(card?.text.includes(expected), card?.text);
  }
});

/** Every number-and-tap phrase in the rendered copy is the shared one. */
test("no other tap count is stated in the marketing, features or showcase copy", () => {
  const texts = [
    ...WORKFLOWS.flatMap((w) => [w.lede, ...w.steps.map((s) => s.body)]),
    ...FEATURE_AREAS.flatMap((f) => [...f.does, f.doesNot]),
    ...showcaseHomeView(SAMPLE_DATA, { mode: "visitor", demoEnabled: true }).cycle.cards.map((c) => c.text),
  ];
  const count = /\b(one|two|three|four|five|\d+)[- ]taps?\b/gi;
  for (const t of texts) for (const m of t.matchAll(count)) assert.ok(t.includes(expected) && expected.includes(m[0]), `"${m[0]}" in: ${t}`);
});

const ZK_COPY = ["src/views", "components/showcase", "components/marketing", "components/lab", "components/cards", "components/stitch", "app/features", "app/how-it-works", "app/lab", "app/demo", "src/modules/demo"];
const ZK_VIEW = /^src\/views\/(marketing|showcase|demo|lab)/;

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) return files(rel);
    return /\.(ts|tsx)$/.test(name) && (!rel.startsWith("src/views/") || (ZK_VIEW.test(rel) && !rel.endsWith("demo-next.ts"))) ? [rel] : [];
  });
}

test("the zone's source files write no tap count by hand outside comments", () => {
  const found: string[] = [];
  for (const f of ZK_COPY.flatMap(files)) {
    readFileSync(join(ROOT, f), "utf8")
      .split("\n")
      .forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return;
        if (/\b(one|two|three|four|five|\d+)[- ]taps?\b/i.test(code)) found.push(`${f}:${i + 1}: ${code}`);
      });
  }
  assert.deepEqual(found, []);
});
