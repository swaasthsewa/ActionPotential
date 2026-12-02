// CR1-P5 and CR1-R25.2 (CR-01 tasks 36.1 and 37.1): the public showcase reads only Sample_Data. This walks the value-import graph
// of the showcase loader (src/views/showcase.ts) and the home component (components/showcase/home.tsx, with the Venn, curtain
// and playground islands it renders) and fails with the chain that reaches a store, the Web wiring, the auth wiring, `pg`, the
// AI Gateway or any JSON file other than generated/sample-data.json. The same reader as tests/unit/client-imports.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { rel } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const ENTRIES = ["src/views/showcase.ts", "components/showcase/home.tsx"].map((p) => join(ROOT, p));
const SAMPLE_JSON = "generated/sample-data.json";

/** Value imports of a file: `import x from`, `import { a } from`, `export ... from`, bare `import "x"`. Type-only ones are skipped. */
function valueImports(source: string): string[] {
  const out: string[] = [];
  const re = /^\s*(import|export)\s+(?!type\b)([^'";]*?)\s*from\s*["']([^"']+)["']/gm;
  for (const m of source.matchAll(re)) {
    const braces = /^\{([^}]*)\}$/.exec(m[2].trim());
    if (braces && braces[1].split(",").every((p) => p.trim() === "" || p.trim().startsWith("type "))) continue;
    out.push(m[3]);
  }
  for (const m of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]);
  return out;
}

/** What the public showcase must never reach (CR1-P5): data stores, the Web and auth wiring, the database driver, AI calls. */
const FORBIDDEN: RegExp[] = [
  /^pg$/,
  /-store\.ts$/,
  /pg-store\.ts$/,
  /\/web-data\.ts$/,
  /\/auth-server\.ts$/,
  /\/pg-client\.ts$/,
  /\/pg-tx\.ts$/,
  /\/tenancy\//,
  /\/ai-gateway\//,
  /\/ai-live\//,
  /\/live-gateway\.ts$/,
  /\/composition\.ts$/,
  /^next\/headers$/,
];

interface Walk {
  files: Set<string>;
  json: Set<string>;
  bad: string[][];
}

function walk(file: string, w: Walk, chain: string[] = []): void {
  if (w.files.has(file)) return;
  w.files.add(file);
  const here = [...chain, rel(ROOT, file)];
  for (const spec of valueImports(readFileSync(file, "utf8"))) {
    if (FORBIDDEN.some((r) => r.test(spec))) {
      w.bad.push([...here, spec]);
      continue;
    }
    if (!spec.startsWith(".")) continue;
    const target = resolve(dirname(file), spec);
    if (target.endsWith(".json")) {
      w.json.add(rel(ROOT, target));
      continue;
    }
    if (!/\.(ts|tsx)$/.test(target)) continue;
    if (!existsSync(target)) {
      w.bad.push([...here, `${spec} (missing)`]);
      continue;
    }
    walk(target, w, here);
  }
}

const graph: Walk = { files: new Set(), json: new Set(), bad: [] };
for (const e of ENTRIES) walk(e, graph);

test("the showcase graph reaches no store, no web-data, no auth wiring, no pg and no AI Gateway", () => {
  assert.deepEqual(graph.bad.map((c) => c.join(" -> ")), []);
});

test("the only data file in the showcase graph is generated/sample-data.json, and the loader imports it", () => {
  assert.deepEqual([...graph.json], [SAMPLE_JSON]);
  assert.match(readFileSync(join(ROOT, "src/views/showcase.ts"), "utf8"), /from "\.\.\/\.\.\/generated\/sample-data\.json" with \{ type: "json" \}/);
});

test("the walk covers the home component, the loader, the demo-next allow-list and the three islands", () => {
  const files = [...graph.files].map((f) => rel(ROOT, f));
  for (const f of ["components/showcase/home.tsx", "src/views/showcase.ts", "src/views/demo-next.ts", "components/showcase/venn.tsx", "components/showcase/xray-curtain.tsx", "components/showcase/playground.tsx"]) {
    assert.ok(files.includes(f), f);
  }
});

test("the reader finds value imports, the JSON import with its attribute, and skips type-only imports", () => {
  assert.deepEqual(
    valueImports('import type { A } from "./a.ts";\nimport { type B } from "./b.ts";\nimport c from "./c.json" with { type: "json" };\nimport "./d.css";\nexport { e } from "./e.ts";'),
    ["./c.json", "./e.ts", "./d.css"],
  );
});
