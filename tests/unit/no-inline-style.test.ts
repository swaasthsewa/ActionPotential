// The CSP is `style-src 'self'` (task 15.1; CR1-R19, CR1-R26, CR1-P6; docs/decisions.md on the CSP), so the App must never put a
// style attribute in its HTML or set one from script. These guards cover every component and page:
//   - no React `style={…}` prop in any .tsx under app/ or components/ (the server HTML would carry style="…");
//   - no `setAttribute("style", …)`, `.style.cssText =` or `.setAttribute('style'` in any .ts or .tsx there (the CSSOM calls
//     el.style.setProperty and removeProperty are allowed, and are how islands write custom properties);
//   - every .tsx that draws an inline <svg> or <math> is a client module ("use client"). When a server component draws an
//     <svg>, React's flight stream can deliver the svg's children in a later chunk (it defers past about 3 KB per row), and the
//     HTML stream then sends them in `<svg aria-hidden="true" style="display:none" id="S:n">`, a style attribute the browser
//     refuses. Inside a client module the children are made during the HTML render itself, so that never happens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { rel as relTo } from "./posix-path.ts";

const ROOT = join(import.meta.dirname, "..", "..");

function files(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, ext));
    else if (ext.test(name)) out.push(p);
  }
  return out;
}

const SOURCES = [...files(join(ROOT, "app"), /\.(ts|tsx)$/), ...files(join(ROOT, "components"), /\.(ts|tsx)$/)];
const TSX = SOURCES.filter((f) => f.endsWith(".tsx"));
const rel = (f: string): string => relTo(ROOT, f);

/** Source without line and block comments, so a comment that names the pattern is not a finding. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

test("there are pages and components to check", () => {
  assert.ok(TSX.length >= 50, `found ${TSX.length} .tsx files`);
});

test("no .tsx under app/ or components/ passes a React style prop (CSP style-src 'self')", () => {
  const bad = TSX.filter((f) => /\bstyle=\{/.test(code(readFileSync(f, "utf8")))).map(rel);
  assert.deepEqual(bad, [], "use a class, or el.style.setProperty from an effect");
});

test("no script under app/ or components/ sets a style attribute; the CSSOM setProperty is the allowed way", () => {
  const pattern = /setAttribute\(\s*["'`]style["'`]|\.style\.cssText\s*=|\bstyle="/;
  const bad = SOURCES.filter((f) => pattern.test(code(readFileSync(f, "utf8")))).map(rel);
  assert.deepEqual(bad, []);
});

test("every .tsx that draws an inline <svg> or <math> is a client module, so React never streams its children in a styled wrapper", () => {
  const drawing = TSX.filter((f) => /<(svg|math)[\s>]/.test(code(readFileSync(f, "utf8"))));
  assert.ok(drawing.length >= 5, `found ${drawing.length} files that draw an svg`);
  const server = drawing.filter((f) => !/^\s*["']use client["'];/.test(readFileSync(f, "utf8"))).map(rel);
  assert.deepEqual(server, [], "add \"use client\" (no hooks needed: it still renders in the server HTML) or move the svg into a client module");
});

test("the guards catch what they are for", () => {
  assert.match(code('<div style={{ color: "red" }} />'), /\bstyle=\{/);
  assert.doesNotMatch(code("// never style={…} here\nconst a = 1;"), /\bstyle=\{/);
  assert.match(code('el.setAttribute("style", "x")'), /setAttribute\(\s*["'`]style["'`]/);
  assert.match(code('export function I() { return <svg viewBox="0 0 1 1" />; }'), /<(svg|math)[\s>]/);
});
