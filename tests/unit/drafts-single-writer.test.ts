// CR2-P2 (static half), CR2-R9.4, CR2-R9.5: no module but src/modules/drafts inserts into the drafts table, so every draft is
// created through composeDraft (or, until the callers move, the DraftService it wraps). Scans the product code, the SQL
// migrations, the MCP server and the seed; tests are left out, since Postgres fixtures insert drafts directly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rel as relPosix } from "./posix-path.ts";

// fileURLToPath, not URL.pathname: on Windows the pathname is "/D:/…", which no file API opens.
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCAN = ["src", "app", "components", "mcp", "seed", "scripts", "db/migrations", "prompts", "power", "infra/lib"];
const SKIP = new Set(["node_modules", ".next", "generated", "cdk.out"]);
const ALLOWED = "src/modules/drafts/";
const INSERT = /\bINSERT\s+INTO\s+(?:"?public"?\.)?"?drafts"?(?![\w])/i;
const COPY = /\bCOPY\s+(?:"?public"?\.)?"?drafts"?\s*(?:\(|FROM)/i;

function* files(dir: string): Generator<string> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    const s = statSync(p);
    if (s.isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|js|mjs|sql)$/.test(n)) yield p;
  }
}

test("only src/modules/drafts writes INSERT INTO drafts (CR2-P2)", () => {
  const writers: string[] = [];
  let scanned = 0;
  for (const top of SCAN) {
    for (const f of files(join(ROOT, top))) {
      scanned++;
      const rel = relPosix(ROOT, f);
      const text = readFileSync(f, "utf8");
      if ((INSERT.test(text) || COPY.test(text)) && !rel.startsWith(ALLOWED)) writers.push(rel);
    }
  }
  assert.ok(scanned > 100, `the scan read ${scanned} files`);
  assert.deepEqual(writers, [], `these files insert into drafts outside ${ALLOWED}: ${writers.join(", ")}`);
});

test("inside src/modules/drafts only the DraftStore's insert writes the table", () => {
  const writers: string[] = [];
  for (const f of files(join(ROOT, ALLOWED))) if (INSERT.test(readFileSync(f, "utf8"))) writers.push(relPosix(ROOT, f));
  assert.deepEqual(writers, ["src/modules/drafts/pg-store.ts"]);
});

test("the pattern finds the forms a writer could use", () => {
  for (const s of ["INSERT INTO drafts (id)", "insert into public.drafts(id)", 'INSERT INTO "drafts" (id)', "INSERT\n  INTO drafts"]) assert.match(s, INSERT, s);
  for (const s of ["INSERT INTO drafts_archive (id)", "INSERT INTO draft_notes (id)", "SELECT * FROM drafts"]) assert.doesNotMatch(s, INSERT, s);
});
