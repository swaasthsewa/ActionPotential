import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrationFiles } from "../../scripts/migrate.ts";

test("migrationFiles lists db/migrations from 0001 in order, with no gaps below the CR-02 slots (0037 to 0049), up to at least 0021", () => {
  const files = migrationFiles("db/migrations");
  assert.ok(files.length >= 21);
  const nums = files.map((f) => Number(f.slice(0, 4)));
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b), "in order");
  const below = nums.filter((n) => n < 37);
  assert.deepEqual(below, Array.from({ length: 36 }, (_, i) => i + 1), "no gaps below 0037");
  // CR-02 reserves 0037 to 0049 by zone; a slot may be empty while its zone's work is not merged (design "Migration slots").
  for (const n of nums.filter((x) => x >= 37)) assert.ok(n <= 49, `migration ${n} is outside the CR-02 slots`);
});

test("migrationFiles refuses a file name outside the numbered pattern", () => {
  const dir = mkdtempSync(join(tmpdir(), "migrations-"));
  writeFileSync(join(dir, "0001_ok.sql"), "SELECT 1;");
  writeFileSync(join(dir, "0002_it's.sql"), "SELECT 1;");
  assert.throws(() => migrationFiles(dir), /unexpected migration file name/);
});
