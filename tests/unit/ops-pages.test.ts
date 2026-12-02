// CR-01 tasks 59.1 and 59.2 (CR1-R54, CR1-R53.6, CR1-R53.7, CR1-P9): a static guard over the operator console tab pages.
// Every tab of src/ops/tabs.ts has app/ops/<slug>/page.tsx, which calls requireOperator() before anything else. No file of
// the console (app/ops, app/api/ops, components/ops) reaches a workspace store or client: the data comes from opsReadStore()
// on the ap_ops pool only. The Flags tab has no control (CR1-R54.5). No console file has a style attribute (CSP).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { OPS_TABS } from "../../src/ops/tabs.ts";
import { rel } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const code = (f: string): string => readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "");
const pagePath = (slug: string): string => join(ROOT, "app", "ops", slug, "page.tsx");

test("every tab has a page whose first awaited call is requireOperator()", () => {
  for (const t of OPS_TABS) {
    const p = pagePath(t.slug);
    assert.ok(existsSync(p), `app/ops/${t.slug}/page.tsx exists`);
    const src = code(p);
    const body = src.slice(src.indexOf("export default async function"));
    assert.ok(body.length > 0, `${t.slug} has a default async page`);
    const firstAwait = /await\s+([A-Za-z_.]+)\s*\(/.exec(body);
    assert.equal(firstAwait?.[1], "requireOperator", `${t.slug}: requireOperator() comes first`);
    assert.match(src, /export const dynamic = "force-dynamic"/, `${t.slug} is rendered per request`);
  }
});

const consoleFiles = [...files(join(ROOT, "app", "ops")), ...files(join(ROOT, "app", "api", "ops")), ...files(join(ROOT, "components", "ops"))];

test("no console file reaches a workspace store or client (only the ap_ops pool)", () => {
  assert.ok(consoleFiles.length >= OPS_TABS.length + 2);
  const banned = /web-data\.ts|auth-server\.ts|\bworkspaceClient\b|\bworkspaceTx\b|\bwithWorkspace\b|src\/views\/[\w-]+-store\.ts|src\/modules\//;
  const offenders = consoleFiles.filter((f) => banned.test(code(f)));
  assert.deepEqual(offenders.map((f) => rel(ROOT, f)), []);
  for (const t of OPS_TABS.filter((x) => x.slug !== "flags")) assert.match(code(pagePath(t.slug)), /opsReadStore\(\)/, `${t.slug} reads through opsReadStore()`);
});

test("the Flags tab offers no control that changes a flag", () => {
  assert.doesNotMatch(code(pagePath("flags")), /<(form|button|input|select|textarea)\b|opsReadStore|method="post"/);
  assert.deepEqual(files(join(ROOT, "app", "api", "ops")).map((f) => rel(ROOT, f)).filter((f) => /flag/i.test(f)), []);
});

test("no console file has a style attribute", () => {
  const offenders = consoleFiles.filter((f) => /\sstyle=\{/.test(code(f)));
  assert.deepEqual(offenders.map((f) => rel(ROOT, f)), []);
});
