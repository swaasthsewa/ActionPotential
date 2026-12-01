// Task 10.4 (AC-R32.9): the safe Markdown reader behind /docs/*. Escaping, link allow-list, and the blocks the docs use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseInline, parseMarkdown, safeHref, slugify, type Block } from "../../src/views/markdown.ts";
import { MarkdownBlocks } from "../../components/markdown-view.ts";

const SLUGS = new Set(["consent", "build-log"]);
const html = (md: string) => renderToStaticMarkup(createElement(MarkdownBlocks, { blocks: parseMarkdown(md, { docSlugs: [...SLUGS], reservedIds: ["main"] }) }));

test("raw HTML stays text and is escaped when rendered", () => {
  const out = html('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n- <b>bold</b>\n\n| a |\n|---|\n| <iframe> |');
  assert.doesNotMatch(out, /<script|<img|<b>|<iframe/);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(out, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(out, /&lt;b&gt;bold&lt;\/b&gt;/);
  assert.match(out, /&lt;iframe&gt;/);
});

test("code blocks and code spans keep their text exactly, escaped", () => {
  const out = html('```html\n<a href="javascript:x">&amp;</a>\n```\n\nRun `a < b && "c"`.');
  assert.match(out, /<pre class="doc-code" tabindex="0"><code class="language-html">&lt;a href=&quot;javascript:x&quot;&gt;&amp;amp;&lt;\/a&gt;<\/code><\/pre>/);
  assert.match(out, /<code>a &lt; b &amp;&amp; &quot;c&quot;<\/code>/);
});

test("dangerous or unknown links become plain text", () => {
  for (const href of [
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "data:text/html,<b>x</b>",
    "vbscript:x",
    "//evil.example/x",
    "file:///etc/passwd",
    "src/views/events.ts",
    "../../etc/passwd",
    "/docs/../secret",
    "unknown.md",
    "docs/decisions.md",
    "java\tscript:x",
    "https://a.example/\"onmouseover=x",
  ]) {
    assert.equal(safeHref(href, SLUGS), null, href);
    const out = html(`[click](${href})`);
    assert.doesNotMatch(out, /<a /, href);
    assert.match(out, /click/, href);
  }
});

test("allowed links: http(s), mailto, anchors, app paths and allow-listed docs", () => {
  assert.deepEqual(safeHref("https://example.com/a?b=1#c", SLUGS), { href: "https://example.com/a?b=1#c", external: true });
  assert.deepEqual(safeHref("mailto:help@acme.example", SLUGS), { href: "mailto:help@acme.example", external: true });
  assert.deepEqual(safeHref("#what-is-stored", SLUGS), { href: "#what-is-stored", external: false });
  assert.deepEqual(safeHref("/demo", SLUGS), { href: "/demo", external: false });
  assert.deepEqual(safeHref("consent.md", SLUGS), { href: "/docs/consent", external: false });
  assert.deepEqual(safeHref("./consent.md#the-public-signing-key", SLUGS), { href: "/docs/consent#the-public-signing-key", external: false });
  assert.deepEqual(safeHref("../docs/build-log.md", SLUGS), { href: "/docs/build-log", external: false });
  const out = html("See [the log](docs/build-log.md) and [site](https://example.com).");
  assert.match(out, /<a href="\/docs\/build-log">the log<\/a>/);
  assert.match(out, /<a href="https:\/\/example.com\/" rel="noopener noreferrer">site<\/a>/);
});

test("headings get unique ids that never repeat a reserved id", () => {
  const blocks = parseMarkdown("# Main\n\n## Limits\n\n## Limits\n\n### `code` *here*", { reservedIds: ["main"] });
  assert.deepEqual(
    blocks.map((b) => (b.type === "heading" ? [b.level, b.id] : null)),
    [
      [1, "main-2"],
      [2, "limits"],
      [2, "limits-2"],
      [3, "code-here"],
    ],
  );
  assert.equal(slugify("What's <stored>?"), "whats-stored");
  assert.equal(slugify("!!!"), "section");
});

test("paragraphs join their lines; inline strong, em, code and escapes", () => {
  const [p] = parseMarkdown("One **bold** and *em* and _em2_\nsecond line with snake_case_name and 5 * 3 and \\*not em\\*.");
  assert.equal(p!.type, "paragraph");
  const out = html("One **bold** and *em* and _em2_\nsecond line with snake_case_name and 5 * 3 and \\*not em\\*.");
  assert.equal(out, '<div class="doc-body"><p>One <strong>bold</strong> and <em>em</em> and <em>em2</em> second line with snake_case_name and 5 * 3 and *not em*.</p></div>');
});

test("lists: nested, ordered with a start, lazy and indented continuation lines", () => {
  const md = "- **First:** starts here\n  and goes on\n  - nested one\n  - nested two\n- Second\nlazy line\n\n3. three\n4. four";
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 2);
  const ul = blocks[0] as Extract<Block, { type: "list" }>;
  assert.equal(ul.ordered, false);
  assert.equal(ul.items.length, 2);
  assert.equal(ul.tight, true);
  assert.equal(ul.items[0]![1]!.type, "list");
  const ol = blocks[1] as Extract<Block, { type: "list" }>;
  assert.equal(ol.ordered, true);
  assert.equal(ol.start, 3);
  assert.equal(
    html(md),
    '<div class="doc-body"><ul><li><strong>First:</strong> starts here and goes on<ul><li>nested one</li><li>nested two</li></ul></li><li>Second lazy line</li></ul><ol start="3"><li>three</li><li>four</li></ol></div>',
  );
});

test("tables: header, alignment, escaped bars and short rows", () => {
  const md = "| Name | Count | Note |\n|:---|---:|:-:|\n| a \\| b | 2 | `x|y` |\n| only |";
  const [t] = parseMarkdown(md);
  assert.equal(t!.type, "table");
  const table = t as Extract<Block, { type: "table" }>;
  assert.deepEqual(table.align, ["left", "right", "center"]);
  assert.equal(table.rows.length, 2);
  const second = table.rows[1];
  assert.ok(second, "the table has a second row");
  assert.equal(second.length, 3, "a short row is padded to the header width");
  const out = html(md);
  assert.match(out, /<th scope="col" class="doc-align-left">Name<\/th>/);
  assert.match(out, /<td class="doc-align-left">a \| b<\/td>/);
  assert.match(out, /<td class="doc-align-center"><code>x\|y<\/code><\/td>/);
  assert.match(out, /role="region" aria-label="Table"/);
});

test("quotes, rules and autolinks", () => {
  const out = html("> quoted *text*\n\n---\n\n<https://example.com/x> and <not a link>");
  assert.match(out, /<blockquote><p>quoted <em>text<\/em><\/p><\/blockquote><hr\/>/);
  assert.match(out, /<a href="https:\/\/example.com\/x" rel="noopener noreferrer">https:\/\/example.com\/x<\/a> and &lt;not a link&gt;/);
});

test("no style attribute and no inner HTML is ever produced", () => {
  const out = html("# T\n\n| a |\n|---|\n| b |\n\n```\ncode\n```\n\n- x\n\n> q");
  assert.doesNotMatch(out, /style=/);
  assert.doesNotMatch(out, /dangerouslySetInnerHTML/);
});

test("deep nesting and unclosed markers terminate and keep the text", () => {
  const deep = Array.from({ length: 50 }, (_, k) => `${"  ".repeat(k)}- level ${k}`).join("\n");
  assert.ok(parseMarkdown(deep).length > 0);
  const brackets = "[".repeat(500) + "x" + "]".repeat(10);
  assert.ok(parseInline(brackets).length > 0);
  const out = html("**open and `tick and [link( and *star");
  assert.match(out, /\*\*open and `tick and \[link\( and \*star/);
  const unclosedFence = parseMarkdown("```\nno end");
  assert.deepEqual(unclosedFence, [{ type: "code", lang: "", text: "no end" }]);
});
