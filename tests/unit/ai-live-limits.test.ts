// CR-02 W3-L4 (CR2-R38.1, CR-A02): every prompts/<purpose>/budget.json carries maxInputTokens and maxOutputTokens, the files
// parse with the live adapters' reader, and a broken file is refused with the purpose and field named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_OUTPUT_TOKENS, outputLimitFor, parseBudgetFile, readBudgetFiles, readOutputLimits } from "../../src/platform/ai-live/output-limits.ts";

const ROOT = fileURLToPath(new URL("../../prompts/", import.meta.url));
const purposes = readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

test("every purpose's budget.json has a whole-number maxOutputTokens within the ceiling", () => {
  assert.ok(purposes.length >= 10, purposes.join(", "));
  const all = readBudgetFiles(ROOT);
  assert.deepEqual(Object.keys(all).sort(), purposes, "every purpose folder has a budget.json");
  for (const [name, b] of Object.entries(all)) {
    assert.ok(Number.isSafeInteger(b.maxOutputTokens) && b.maxOutputTokens > 0 && b.maxOutputTokens <= MAX_OUTPUT_TOKENS, name);
    assert.ok(b.maxInputTokens > 0, name);
  }
  // Drafts are 70 words or fewer (prompts.md), so a draft purpose needs far less output than an extraction.
  assert.ok(all.follow_up_draft!.maxOutputTokens <= 500 && all.revival_draft!.maxOutputTokens <= 500);
  assert.ok(all.chat_extract!.maxOutputTokens >= 1000 && all.email_extract!.maxOutputTokens >= 1000);
  const limits = readOutputLimits(ROOT);
  assert.equal(limits.revival_draft, all.revival_draft!.maxOutputTokens);
});

test("a budget.json without maxOutputTokens, or with a bad value, is refused with its purpose and field", () => {
  assert.deepEqual(parseBudgetFile("p", '{ "version": 2, "maxInputTokens": 10, "maxOutputTokens": 5 }'), { version: 2, maxInputTokens: 10, maxOutputTokens: 5 });
  assert.throws(() => parseBudgetFile("p", '{ "maxInputTokens": 10 }'), /prompts\/p\/budget\.json needs maxOutputTokens/);
  for (const v of ["0", "-1", "1.5", '"400"', "null", String(MAX_OUTPUT_TOKENS + 1)]) {
    assert.throws(() => parseBudgetFile("q", `{ "maxInputTokens": 10, "maxOutputTokens": ${v} }`), /prompts\/q\/budget\.json needs maxOutputTokens/, v);
  }
  assert.throws(() => parseBudgetFile("r", '{ "maxOutputTokens": 10 }'), /needs maxInputTokens/);
  assert.throws(() => parseBudgetFile("s", "{nope"), /not valid JSON/);
  assert.throws(() => parseBudgetFile("t", "[1]"), /needs maxInputTokens/);
});

test("readBudgetFiles skips folders without a budget and stops on a broken one", () => {
  const dir = mkdtempSync(join(tmpdir(), "ap-budgets-"));
  try {
    mkdirSync(join(dir, "good"));
    writeFileSync(join(dir, "good", "budget.json"), '{ "maxInputTokens": 100, "maxOutputTokens": 50 }');
    mkdirSync(join(dir, "empty"));
    writeFileSync(join(dir, "loose.json"), "{}");
    assert.deepEqual(readOutputLimits(dir), { good: 50 });
    mkdirSync(join(dir, "broken"));
    writeFileSync(join(dir, "broken", "budget.json"), '{ "maxInputTokens": 100 }');
    assert.throws(() => readBudgetFiles(dir), /prompts\/broken\/budget\.json needs maxOutputTokens/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("outputLimitFor uses the purpose's own limit, else the fallback, and ignores inherited keys", () => {
  assert.equal(outputLimitFor({ a: 300 }, "a", 1024), 300);
  assert.equal(outputLimitFor({ a: 300 }, "b", 1024), 1024);
  assert.equal(outputLimitFor(undefined, "a", 1024), 1024);
  assert.equal(outputLimitFor({}, "toString", 1024), 1024);
  assert.equal(outputLimitFor({ a: 0 }, "a", 9), 9);
});
