import { test } from "node:test";
import assert from "node:assert/strict";
import { checkText } from "../../scripts/check-copy.ts";

const rules = (file: string, text: string) => checkText(file, text).map((v) => v.rule);

test("clean copy passes", () => {
  assert.deepEqual(checkText("docs/a.md", "We help you follow up with people who agreed to hear from you."), []);
});

for (const w of ["guaranteed", "100%", "revolutionary", "game-changing", "skyrocket", "unlock", "supercharge", "effortless", "legally compliant", "certified"]) {
  test(`banned word fails: ${w}`, () => {
    assert.ok(rules("docs/a.md", `This is ${w} stuff.`).includes("word"));
  });
}

test("spam fails except in 'not spam' help text", () => {
  assert.ok(rules("docs/a.md", "No spam here").includes("word"));
  assert.deepEqual(checkText("docs/a.md", "This is not spam, it is consented."), []);
});

for (const c of ["DPDP certified", "100% compliant", "legally verified", "Consent Manager"]) {
  test(`banned claim fails: ${c}`, () => {
    assert.ok(rules("docs/a.md", `We are ${c}.`).includes("claim"));
  });
}

test("allow marker exempts a line", () => {
  assert.deepEqual(checkText("docs/a.md", "Banned: guaranteed <!-- check-copy:allow -->"), []);
});

test("compliance page needs 'Not legal advice'", () => {
  assert.ok(rules("app/compliance/page.tsx", "<p>Hello</p>").includes("compliance-page"));
  assert.deepEqual(checkText("app/compliance/page.tsx", "<p>Not legal advice</p>"), []);
});

test("simulated output needs the *Simulated* label", () => {
  assert.ok(rules("components/Thread.tsx", "Show simulated output here").includes("simulated-label"));
  assert.deepEqual(checkText("components/Thread.tsx", "*Simulated* output here"), []);
  assert.ok(rules("components/SimulatedReply.tsx", "<div/>").includes("simulated-label"));
});
