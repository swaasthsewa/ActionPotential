// CR1-R53.4 (CR-01 task 56.2): no page links to the operator console. Every file under app/ and components/ outside app/ops
// is read, and none may hold an href, action, Link or redirect to /ops or /api/ops. The console's own pages (app/ops) link to
// each other, and its route handlers (app/api/ops) redirect within the zone, so those two folders are left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { toPosix } from "./posix-path.ts";

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(tsx?|jsx?|mdx?|html)$/.test(name)) out.push(toPosix(p));
  }
  return out;
}

// A quoted or templated path that is /ops or /api/ops, or starts with /ops/ or /api/ops/ (also /ops?…, /ops#…).
const OPS_LINK = /["'`](?:https?:\/\/[^"'`/]*)?\/(?:api\/)?ops(?=["'`/?#])/;

function opsLinks(text: string): number[] {
  return text.split(/\r?\n/).flatMap((line, i) => (OPS_LINK.test(line) ? [i + 1] : []));
}

test("the matcher finds links and redirects to the zone and nothing else", () => {
  for (const line of ['<a href="/ops">', "href={'/ops/health'}", "redirect(`/ops/signin?error=x`)", 'action="/api/ops/signout"', '"https://example.com/ops"', '"/ops#top"'])
    assert.deepEqual(opsLinks(line), [1], line);
  for (const line of ['<a href="/opsx">', '"/shops"', '"/people/ops"', "// the /ops console", '"/api/opsy"']) assert.deepEqual(opsLinks(line), [], line);
});

test("no page or component outside the console links to /ops (CR1-R53.4)", () => {
  const scanned = [...files("app"), ...files("components")].filter((f) => !f.startsWith("app/ops/") && !f.startsWith("app/api/ops/"));
  assert.ok(scanned.length > 50, "the app and component files were read");
  const found = scanned.flatMap((f) => opsLinks(readFileSync(f, "utf8")).map((line) => `${f}:${line}`));
  assert.deepEqual(found, []);
});
