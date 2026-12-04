// CR-02 W6-06 (CR2-R47.3): docs/README.md is the index GitHub shows for docs/, and the README's links keep working.
// Checked: the index lists every page in docs/ once (plus the manual and its PDF), under the four groups, with relative
// links only; and every relative link in README.md and docs/README.md points at a file or folder in the repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");

/** Markdown link targets, outside code spans and fences. */
function linkTargets(md: string): string[] {
  const text = md.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
}

const isRelative = (href: string): boolean => !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("/") && !href.startsWith("#");

test("docs/README.md lists every page in docs/ once, with the manual and its PDF, in the four groups", () => {
  assert.ok(existsSync(join(ROOT, "docs", "README.md")), "docs/README.md exists");
  const index = read("docs/README.md");
  for (const h of ["## Start here", "## Features", "## Kiro and build", "## Ops and security"]) assert.ok(index.includes(`\n${h}\n`), h);
  const links = linkTargets(index);
  const pages = readdirSync(join(ROOT, "docs")).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
  assert.equal(pages.length, 22, "22 pages in docs/");
  for (const p of pages) assert.equal(links.filter((l) => l === p).length, 1, `${p} is listed once`);
  for (const p of ["manual/README.md", "manual/ActionPotential-manual.pdf"]) assert.ok(links.includes(p), p);
});

test("docs/README.md uses relative links only", () => {
  for (const href of linkTargets(read("docs/README.md"))) assert.ok(isRelative(href), `relative: ${href}`);
});

test("every relative link in README.md and docs/README.md points at a file or folder that exists", () => {
  for (const file of ["README.md", "docs/README.md"]) {
    if (!existsSync(join(ROOT, file))) assert.fail(`${file} is missing`);
    const base = dirname(join(ROOT, file));
    const targets = linkTargets(read(file)).filter(isRelative);
    assert.ok(targets.length > 5, `${file} has relative links`);
    for (const href of targets) {
      const path = decodeURIComponent(href.split("#")[0]!.split("?")[0]!);
      assert.ok(existsSync(resolve(base, path)), `${file}: ${href} exists`);
    }
  }
});
