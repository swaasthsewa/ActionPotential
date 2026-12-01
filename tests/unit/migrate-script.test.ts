import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrationFiles } from "../../scripts/migrate.ts";

test("migrationFiles lists db/migrations 0001 to 0020 in order", () => {
  const files = migrationFiles("db/migrations");
  assert.equal(files.length, 20);
  assert.deepEqual(files.map((f) => f.slice(0, 4)), Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(4, "0")));
});

test("migrationFiles refuses a file name outside the numbered pattern", () => {
  const dir = mkdtempSync(join(tmpdir(), "migrations-"));
  writeFileSync(join(dir, "0001_ok.sql"), "SELECT 1;");
  writeFileSync(join(dir, "0002_it's.sql"), "SELECT 1;");
  assert.throws(() => migrationFiles(dir), /unexpected migration file name/);
});
