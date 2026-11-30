import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ignoredKiroFiles } from "../../scripts/check-kiro-ignored.ts";

function repo(ignore: string): string {
  const d = mkdtempSync(join(tmpdir(), "kiro-"));
  execFileSync("git", ["init", "-q"], { cwd: d });
  mkdirSync(join(d, ".kiro", "steering"), { recursive: true });
  writeFileSync(join(d, ".kiro", "steering", "a.md"), "x");
  writeFileSync(join(d, ".gitignore"), ignore);
  return d;
}

test("passes when nothing under .kiro is ignored", () => {
  assert.deepEqual(ignoredKiroFiles(repo("/node_modules/\n")), []);
});

test("fails on a planted ignore rule", () => {
  assert.deepEqual(ignoredKiroFiles(repo("*.md\n")), [".kiro/steering/a.md"]);
  assert.ok(ignoredKiroFiles(repo(".kiro/\n")).length > 0);
});

test("the real tree passes", () => {
  assert.deepEqual(ignoredKiroFiles("."), []);
});
