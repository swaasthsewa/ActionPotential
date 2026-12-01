// A small, safe Markdown reader for the Docs_Pages (task 10.4, AC-R32.9). Pure: no I/O, no React.
// It turns Markdown into a tree of plain data (headings, paragraphs, lists, code, links, tables, quotes, rules). It never
// produces HTML: raw HTML in the source stays text, and the page renders the tree with React, which escapes every string.
// Links keep only http(s), mailto, in-page anchors and app paths; a link to another Docs_Page file becomes /docs/<slug>
// only when the slug is on the allow-list. Every other link is shown as its text alone.

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "link"; href: string; external: boolean; children: Inline[] };

export type Align = "left" | "center" | "right" | null;

export type Block =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; id: string; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; ordered: boolean; start: number; tight: boolean; items: Block[][] }
  | { type: "code"; lang: string; text: string }
  | { type: "table"; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { type: "quote"; children: Block[] }
  | { type: "rule" };

export interface MarkdownOptions {
  /** Slugs that may be linked as /docs/<slug>. A link to "<slug>.md" or "docs/<slug>.md" outside this list becomes text. */
  docSlugs?: readonly string[];
  /** Heading ids that are already taken on the page (for example "main"), so a heading never repeats one. */
  reservedIds?: readonly string[];
}

/** Lists nested deeper than this are read as plain paragraphs, so no input can recurse without bound. */
const MAX_DEPTH = 8;

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const isBlank = (s: string) => s.trim() === "";
const indentOf = (s: string) => s.length - s.trimStart().length;

export function parseMarkdown(source: string, opts: MarkdownOptions = {}): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  const used = new Set<string>(opts.reservedIds ?? []);
  const ctx: Ctx = { used, docSlugs: new Set(opts.docSlugs ?? []) };
  return parseBlocks(lines, ctx, 0);
}

interface Ctx {
  used: Set<string>;
  docSlugs: Set<string>;
}

function startsBlock(line: string, next: string | undefined): boolean {
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || LIST_ITEM.test(line) || QUOTE.test(line) || isTableStart(line, next);
}

function isTableStart(line: string, next: string | undefined): boolean {
  return line.includes("|") && next !== undefined && next.includes("-") && TABLE_SEP.test(next) && splitRow(line).length === splitRow(next).length;
}

function parseBlocks(lines: string[], ctx: Ctx, depth: number): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[2]!;
      const indent = fence[1]!.length;
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`).test(lines[i]!)) {
        const l = lines[i]!;
        body.push(l.slice(Math.min(indent, indentOf(l))));
        i++;
      }
      i++; // closing fence (or end of input)
      out.push({ type: "code", lang: fence[3]!.replace(/[^\w+-]/g, "").slice(0, 20), text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const children = parseInline(heading[2] ?? "", ctx);
      out.push({ type: "heading", level: heading[1]!.length as 1 | 2 | 3 | 4 | 5 | 6, id: uniqueId(plainText(children), ctx.used), children });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      out.push({ type: "rule" });
      i++;
      continue;
    }
    if (isTableStart(line, lines[i + 1])) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]!).map((c): Align => {
        const t = c.trim();
        if (t.startsWith(":") && t.endsWith(":")) return "center";
        if (t.endsWith(":")) return "right";
        if (t.startsWith(":")) return "left";
        return null;
      });
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !isBlank(lines[i]!) && lines[i]!.includes("|")) {
        const cells = splitRow(lines[i]!);
        const fitted = header.map((_, k) => cells[k] ?? "");
        rows.push(fitted.map((c) => parseInline(c.trim(), ctx)));
        i++;
      }
      out.push({ type: "table", align, header: header.map((c) => parseInline(c.trim(), ctx)), rows });
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && !isBlank(lines[i]!)) {
        const q = QUOTE.exec(lines[i]!);
        body.push(q ? q[1]! : lines[i]!);
        i++;
      }
      out.push({ type: "quote", children: depth < MAX_DEPTH ? parseBlocks(body, ctx, depth + 1) : [{ type: "paragraph", children: parseInline(body.join(" "), ctx) }] });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item && depth < MAX_DEPTH) {
      const consumed = parseList(lines, i, ctx, depth);
      out.push(consumed.block);
      i = consumed.next;
      continue;
    }
    // Paragraph: this line and every following line until a blank line or the start of another block.
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]!) && !startsBlock(lines[i]!, lines[i + 1])) {
      para.push(lines[i]!.trim());
      i++;
    }
    out.push({ type: "paragraph", children: parseInline(para.join(" "), ctx) });
  }
  return out;
}

function parseList(lines: string[], start: number, ctx: Ctx, depth: number): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const baseIndent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const items: string[][] = [];
  let tight = true;
  let i = start;
  let sawBlank = false;
  while (i < lines.length) {
    const line = lines[i]!;
    const m = LIST_ITEM.exec(line);
    if (m && m[1]!.length === baseIndent && /\d/.test(m[2]!) === ordered) {
      if (sawBlank && items.length > 0) tight = false;
      sawBlank = false;
      const contentOffset = baseIndent + m[2]!.length + 1;
      items.push([" ".repeat(contentOffset) + (m[3] ?? "")]);
      i++;
      continue;
    }
    if (isBlank(line)) {
      // A blank line ends the list unless the next non-blank line is indented under the item or is another item.
      let j = i + 1;
      while (j < lines.length && isBlank(lines[j]!)) j++;
      const next = lines[j];
      const nextItem = next === undefined ? null : LIST_ITEM.exec(next);
      const continues = next !== undefined && (indentOf(next) > baseIndent || (nextItem !== null && nextItem[1]!.length === baseIndent && /\d/.test(nextItem[2]!) === ordered));
      if (!continues) break;
      sawBlank = true;
      items[items.length - 1]!.push("");
      i++;
      continue;
    }
    if (indentOf(line) > baseIndent) {
      items[items.length - 1]!.push(line);
      i++;
      continue;
    }
    // A line that is not indented continues the item's paragraph (lazy continuation) unless it starts a new block.
    if (!sawBlank && !startsBlock(line, lines[i + 1])) {
      items[items.length - 1]!.push(line);
      i++;
      continue;
    }
    break;
  }
  const parsed = items.map((itemLines) => {
    const first = itemLines[0]!;
    const offset = indentOf(first);
    const body = itemLines.map((l) => l.slice(Math.min(offset, indentOf(l))));
    if (sawBlankInside(body)) tight = false;
    return parseBlocks(body, ctx, depth + 1);
  });
  return { block: { type: "list", ordered, start: ordered ? Number.parseInt(first[2]!, 10) || 1 : 1, tight, items: parsed }, next: i };
}

/** A blank line between two paragraphs of one item makes the list loose; a blank line before a nested list does not. */
function sawBlankInside(body: string[]): boolean {
  for (let k = 1; k < body.length - 1; k++) {
    if (isBlank(body[k]!) && !isBlank(body[k - 1]!) && !LIST_ITEM.test(body[k - 1]!) && !LIST_ITEM.test(body[k + 1]!) && !isBlank(body[k + 1]!)) return true;
  }
  return false;
}

/** Splits a table row on "|" outside code spans; "\|" is a literal bar. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  for (let k = 0; k < s.length; k++) {
    const c = s[k]!;
    if (c === "\\" && s[k + 1] === "|") {
      cur += "|";
      k++;
    } else if (c === "`") {
      inCode = !inCode;
      cur += c;
    } else if (c === "|" && !inCode) {
      cells.push(cur);
      cur = "";
    } else cur += c;
  }
  cells.push(cur);
  return cells;
}

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;

export function parseInline(src: string, ctx: Pick<Ctx, "docSlugs"> = { docSlugs: new Set() }, depth = 0): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ type: "text", text });
    text = "";
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\\" && i + 1 < src.length && PUNCT.test(src[i + 1]!)) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (c === "`") {
      let n = 0;
      while (src[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      const end = findTicks(src, i + n, n);
      if (end >= 0) {
        flush();
        let code = src.slice(i + n, end);
        if (code.length > 1 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") code = code.slice(1, -1);
        out.push({ type: "code", text: code });
        i = end + n;
        continue;
      }
      text += ticks;
      i += n;
      continue;
    }
    if (depth < MAX_DEPTH && c === "[") {
      const link = readLink(src, i);
      if (link) {
        flush();
        const children = parseInline(link.label, ctx, depth + 1);
        const safe = safeHref(link.href, ctx.docSlugs);
        if (safe) out.push({ type: "link", href: safe.href, external: safe.external, children });
        else out.push(...children);
        i = link.end;
        continue;
      }
    }
    if (c === "<") {
      const auto = /^<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/.exec(src.slice(i));
      if (auto) {
        const safe = safeHref(auto[1]!, ctx.docSlugs);
        flush();
        if (safe) out.push({ type: "link", href: safe.href, external: safe.external, children: [{ type: "text", text: auto[1]!.replace(/^mailto:/, "") }] });
        else out.push({ type: "text", text: auto[0] });
        i += auto[0].length;
        continue;
      }
    }
    if (depth < MAX_DEPTH && (c === "*" || c === "_")) {
      const double = src[i + 1] === c;
      const marker = double ? c + c : c;
      const prev = src[i - 1];
      const leftOk = src[i + marker.length] !== undefined && !/\s/.test(src[i + marker.length]!) && (c === "*" || prev === undefined || !/[\p{L}\p{N}]/u.test(prev));
      if (leftOk) {
        const end = findCloser(src, i + marker.length, marker);
        if (end > i + marker.length) {
          flush();
          const children = parseInline(src.slice(i + marker.length, end), ctx, depth + 1);
          out.push(double ? { type: "strong", children } : { type: "em", children });
          i = end + marker.length;
          continue;
        }
      }
      text += marker;
      i += marker.length;
      continue;
    }
    text += c;
    i++;
  }
  flush();
  return out;
}

function findTicks(src: string, from: number, n: number): number {
  let k = from;
  while (k < src.length) {
    const at = src.indexOf("`".repeat(n), k);
    if (at < 0) return -1;
    let run = 0;
    while (src[at + run] === "`") run++;
    if (run === n) return at;
    k = at + run;
  }
  return -1;
}

function findCloser(src: string, from: number, marker: string): number {
  const c = marker[0]!;
  let k = from;
  while (k < src.length) {
    if (src[k] === "\\") {
      k += 2;
      continue;
    }
    if (src[k] === "`") {
      let n = 0;
      while (src[k + n] === "`") n++;
      const end = findTicks(src, k + n, n);
      k = end >= 0 ? end + n : k + n;
      continue;
    }
    if (src.startsWith(marker, k) && !/\s/.test(src[k - 1] ?? " ")) {
      const after = src[k + marker.length];
      const doubleClash = marker.length === 1 && after === c;
      const rightOk = c === "*" || after === undefined || !/[\p{L}\p{N}]/u.test(after);
      if (!doubleClash && rightOk) return k;
      if (doubleClash) {
        k += 2;
        continue;
      }
    }
    k++;
  }
  return -1;
}

function readLink(src: string, at: number): { label: string; href: string; end: number } | null {
  let depth = 0;
  let k = at;
  for (; k < src.length; k++) {
    const c = src[k];
    if (c === "\\") {
      k++;
      continue;
    }
    if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) break;
    }
  }
  if (depth !== 0 || src[k + 1] !== "(") return null;
  const m = /^\(\s*<?([^\s()<>]*)>?(?:\s+"[^"]*")?\s*\)/.exec(src.slice(k + 1));
  if (!m) return null;
  return { label: src.slice(at + 1, k), href: m[1]!, end: k + 1 + m[0].length };
}

/**
 * The only links a Docs_Page may carry. Returns null for anything else (javascript:, data:, protocol-relative, file paths
 * in the repository), and the link is then shown as text.
 */
export function safeHref(raw: string, docSlugs: ReadonlySet<string>): { href: string; external: boolean } | null {
  const href = raw.trim();
  if (href === "" || /[\s"'<>`\\]/.test(href) || /[\u0000-\u001f\u007f]/.test(href)) return null;
  if (/^https?:\/\//i.test(href)) {
    try {
      const u = new URL(href);
      return u.protocol === "https:" || u.protocol === "http:" ? { href: u.toString(), external: true } : null;
    } catch {
      return null;
    }
  }
  if (/^mailto:[^@/:]+@[^@/:]+$/i.test(href)) return { href, external: true };
  if (/^#[A-Za-z0-9_-]+$/.test(href)) return { href, external: false };
  // Another Docs_Page file: "consent.md", "./consent.md", "docs/consent.md", "../docs/consent.md", with an optional anchor.
  const doc = /^(?:\.\/|\.\.\/)*(?:docs\/)?([a-z0-9-]+)\.md(#[A-Za-z0-9_-]+)?$/.exec(href);
  if (doc) return docSlugs.has(doc[1]!) ? { href: `/docs/${doc[1]}${doc[2] ?? ""}`, external: false } : null;
  // An app path such as /demo or /docs/consent. Never "//host" (protocol-relative).
  if (/^\/(?!\/)[A-Za-z0-9._~\-/]*(#[A-Za-z0-9_-]+)?$/.test(href) && !href.includes("..")) return { href, external: false };
  return null;
}

export function plainText(inl: readonly Inline[]): string {
  return inl.map((n) => (n.type === "text" || n.type === "code" ? n.text : plainText(n.children))).join("");
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 80) || "section"
  );
}

function uniqueId(text: string, used: Set<string>): string {
  const base = slugify(text);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}
