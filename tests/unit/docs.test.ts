// Task 10.4 and 30.1 (AC-R32.9, AC-R24.5): /docs and /docs/[slug]. Allow-listed slugs only, one Docs_Page per [GP] feature,
// the build-log page renders, and every page holds its "what, limits, troubleshooting" sections.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DOC_PAGES, DOC_SLUGS, docPageView, docsIndexView, findDoc } from "../../src/views/docs.ts";
import { readDocFile } from "../../src/views/docs-store.ts";
import { MarkdownBlocks } from "../../components/markdown-view.ts";
import { checkText } from "../../scripts/check-copy.ts";

// CR2-R33.1 (W2-Z1): a page per CR-02 feature (people, reminders, campaigns, account) sits before the demo page.
const FEATURE_SLUGS = ["imports", "expo-mode", "consent", "review-queue", "approvals", "revival", "people", "reminders", "campaigns", "account", "demo", "mcp-and-power", "kiro-usage", "security-and-privacy"];

test("the index lists every Docs_Page, the [GP] features and the build log", () => {
  const v = docsIndexView();
  assert.deepEqual(DOC_SLUGS, [...FEATURE_SLUGS, "build-log"]);
  assert.deepEqual(v.items.map((i) => i.href), DOC_SLUGS.map((s) => `/docs/${s}`));
  assert.ok(v.sentence.length > 0);
  for (const i of v.items) assert.ok(i.title && i.summary, i.href);
});

test("a slug outside the allow-list is not found, and the loader is never called with it", () => {
  const asked: string[] = [];
  const load = (f: string) => {
    asked.push(f);
    return "# x";
  };
  for (const slug of ["../package", "decisions", "consent.md", "CONSENT", "consent/", "", "build-log/../../.env", undefined, null, 42, ["consent"]]) {
    assert.deepEqual(docPageView(slug, load), { state: "not_found" }, String(slug));
  }
  assert.deepEqual(asked, []);
  assert.equal(findDoc("__proto__"), null);
  assert.equal(findDoc("constructor"), null);
});

test("an allow-listed slug asks only for its fixed file, and the first h1 becomes the page heading", () => {
  const asked: string[] = [];
  const v = docPageView("consent", (f) => {
    asked.push(f);
    return "# Consent records\n\nIntro.\n\n## What is stored\n\n- one";
  });
  assert.deepEqual(asked, ["consent.md"]);
  assert.equal(v.state, "ready");
  if (v.state !== "ready") return;
  assert.equal(v.heading, "Consent records");
  assert.ok(!v.blocks.some((b) => b.type === "heading" && b.level === 1), "only the page has an h1");
  assert.equal(v.sentence, findDoc("consent")!.summary);
});

test("a file that cannot be read gives the error state, with fixed words", () => {
  const v = docPageView("demo", () => {
    throw new Error("ENOENT /secret/path");
  });
  assert.equal(v.state, "error");
  if (v.state !== "error") return;
  assert.equal(v.message, "This page could not be loaded right now. Try again in a moment.");
  assert.doesNotMatch(v.message, /ENOENT|secret/);
  assert.equal(docPageView("demo", () => "x".repeat(1_000_001)).state, "error", "an oversized file is not rendered");
});

test("the file reader refuses any name that is not a Docs_Page file", () => {
  for (const f of ["../package.json", "decisions.md", "/etc/passwd", "consent.md/../../x", "README.md"]) {
    assert.throws(() => readDocFile(f), /not a Docs_Page file/, f);
  }
});

test("every Docs_Page file exists, renders, and the build-log page renders (task 10.4 Done when)", () => {
  for (const p of DOC_PAGES) {
    assert.ok(existsSync(`docs/${p.file}`), p.file);
    const v = docPageView(p.slug, (f) => readDocFile(f));
    assert.equal(v.state, "ready", p.slug);
    if (v.state !== "ready") continue;
    const out = renderToStaticMarkup(createElement(MarkdownBlocks, { blocks: v.blocks }));
    assert.ok(out.length > 200, p.slug);
    assert.doesNotMatch(out, /<script|style=/, p.slug);
  }
  const log = docPageView("build-log", (f) => readDocFile(f));
  assert.equal(log.state, "ready");
  if (log.state === "ready") assert.equal(log.heading, "Build log");
});

test("each feature page says what it does, its limits and troubleshooting, and passes the copy check (AC-R32.9, AC-R23.9)", () => {
  for (const slug of FEATURE_SLUGS) {
    const file = `docs/${findDoc(slug)!.file}`;
    const text = readFileSync(file, "utf8");
    assert.match(text, /^## What it does/m, `${slug}: what`);
    assert.match(text, /^## Limits/m, `${slug}: limits`);
    assert.match(text, /^## Troubleshooting/m, `${slug}: troubleshooting`);
    assert.deepEqual(checkText(file, text), [], slug);
  }
});

test("links between Docs_Pages resolve to allow-listed pages only", () => {
  for (const p of DOC_PAGES) {
    const text = readFileSync(`docs/${p.file}`, "utf8");
    for (const m of text.matchAll(/\]\((?:\.\/)?([a-z0-9-]+)\.md(?:#[^)]*)?\)/g)) {
      assert.ok(DOC_SLUGS.includes(m[1]!), `${p.file} links to ${m[1]}.md`);
    }
  }
});
