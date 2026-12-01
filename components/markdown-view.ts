// Renders the Markdown tree of src/views/markdown.ts as React elements (task 10.4). Written with createElement instead of JSX
// so the unit tests can render it with react-dom/server. Every string goes in as a React text child, which React escapes;
// nothing here sets inner HTML or a style attribute.
import { createElement as h, Fragment, type ReactNode } from "react";
import type { Block, Inline } from "../src/views/markdown.ts";

function inline(nodes: readonly Inline[], keyBase: string): ReactNode[] {
  return nodes.map((n, k) => {
    const key = `${keyBase}.${k}`;
    switch (n.type) {
      case "text":
        return h(Fragment, { key }, n.text);
      case "code":
        return h("code", { key }, n.text);
      case "strong":
        return h("strong", { key }, ...inline(n.children, key));
      case "em":
        return h("em", { key }, ...inline(n.children, key));
      case "link":
        return h("a", n.external ? { key, href: n.href, rel: "noopener noreferrer" } : { key, href: n.href }, ...inline(n.children, key));
    }
  });
}

function block(b: Block, key: string, tight: boolean): ReactNode {
  switch (b.type) {
    case "heading":
      return h(`h${b.level}`, { key, id: b.id }, ...inline(b.children, key));
    case "paragraph":
      return tight ? h(Fragment, { key }, ...inline(b.children, key)) : h("p", { key }, ...inline(b.children, key));
    case "list": {
      const items = b.items.map((blocks, k) => h("li", { key: `${key}.${k}` }, ...blocks.map((c, j) => block(c, `${key}.${k}.${j}`, b.tight))));
      return b.ordered ? h("ol", b.start !== 1 ? { key, start: b.start } : { key }, ...items) : h("ul", { key }, ...items);
    }
    case "code":
      return h("pre", { key, className: "doc-code", tabIndex: 0 }, h("code", { className: b.lang ? `language-${b.lang}` : undefined }, b.text));
    case "table":
      return h(
        "div",
        { key, className: "doc-table", tabIndex: 0, role: "region", "aria-label": "Table" },
        h(
          "table",
          null,
          h("thead", null, h("tr", null, ...b.header.map((c, k) => h("th", { key: k, scope: "col", className: b.align[k] ? `doc-align-${b.align[k]}` : undefined }, ...inline(c, `${key}.h${k}`))))),
          h("tbody", null, ...b.rows.map((row, r) => h("tr", { key: r }, ...row.map((c, k) => h("td", { key: k, className: b.align[k] ? `doc-align-${b.align[k]}` : undefined }, ...inline(c, `${key}.${r}.${k}`)))))),
        ),
      );
    case "quote":
      return h("blockquote", { key }, ...b.children.map((c, k) => block(c, `${key}.${k}`, false)));
    case "rule":
      return h("hr", { key });
  }
}

export function MarkdownBlocks({ blocks }: { blocks: readonly Block[] }): ReactNode {
  return h("div", { className: "doc-body" }, ...blocks.map((b, k) => block(b, String(k), false)));
}
