// Browser islands ("use client") must not reach server-only code: node built-ins (node:crypto and others), Postgres stores or
// the Web wiring. A broken import here only shows up as a failed `next build`, so this guard walks each island's import graph
// (value imports only; `import type` is erased) and fails early with the chain that leads to the server module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { rel } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Value imports of a file: `import x from`, `import { a } from`, `export ... from`. Type-only imports and exports are skipped. */
function valueImports(source: string): string[] {
  const out: string[] = [];
  const re = /^\s*(import|export)\s+(?!type\b)([^'";]*?)\s*from\s*["']([^"']+)["']/gm;
  for (const m of source.matchAll(re)) {
    const clause = m[2];
    // `import { type A, type B } from` imports nothing at run time.
    const braces = /^\{([^}]*)\}$/.exec(clause.trim());
    if (braces && braces[1].split(",").every((p) => p.trim() === "" || p.trim().startsWith("type "))) continue;
    out.push(m[3]);
  }
  for (const m of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]);
  return out;
}

const SERVER_ONLY = [/^node:/, /^pg$/, /pg-store\.ts$/, /-store\.ts$/, /\/web-data\.ts$/, /\/auth-server\.ts$/, /\/pg-client\.ts$/];

function chainToServer(file: string, seen = new Set<string>()): string[] | null {
  if (seen.has(file)) return null;
  seen.add(file);
  const src = readFileSync(file, "utf8");
  for (const spec of valueImports(src)) {
    if (SERVER_ONLY.some((r) => r.test(spec))) return [rel(ROOT, file), spec];
    if (!spec.startsWith(".")) continue;
    const target = resolve(dirname(file), spec);
    if (!existsSync(target) || !/\.(ts|tsx)$/.test(target)) continue;
    const rest = chainToServer(target, seen);
    if (rest) return [rel(ROOT, file), ...rest];
  }
  return null;
}

const islands = [...files(join(ROOT, "components")), ...files(join(ROOT, "app"))].filter((f) => /^\s*["']use client["']/.test(readFileSync(f, "utf8")));

test("there are client islands to check", () => {
  assert.ok(islands.length >= 10, `found ${islands.length}`);
});

test("no client island imports server-only code, directly or through another module", () => {
  const bad = islands.map((f) => chainToServer(f)).filter((c): c is string[] => c !== null).map((c) => c.join(" -> "));
  assert.deepEqual(bad, []);
});

test("the import reader skips type-only imports", () => {
  assert.deepEqual(valueImports('import type { A } from "./a.ts";\nimport { type B } from "./b.ts";\nimport { c } from "./c.ts";\nexport { d } from "./d.ts";'), ["./c.ts", "./d.ts"]);
});
