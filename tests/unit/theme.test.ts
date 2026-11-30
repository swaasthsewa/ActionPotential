import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkTokens } from "../../scripts/check-contrast.ts";
import { INIT_SCRIPT, INIT_SCRIPT_HASH, THEMES, THEME_STORAGE_KEY } from "../../src/platform/theme/init-script.ts";
import { securityHeaders } from "../../src/platform/security/headers.ts";
import noRawHex from "../../eslint-rules/no-raw-hex.js";

const tokens = JSON.parse(readFileSync("styles/tokens.json", "utf8"));
const css = readFileSync("styles/tokens.css", "utf8");

/** Body of the first rule whose selector list contains `selector`, optionally inside an at-rule block. */
function block(source: string, selector: string): string {
  const i = source.indexOf(selector);
  assert.ok(i >= 0, `selector ${selector} missing`);
  const open = source.indexOf("{", i);
  return source.slice(open + 1, source.indexOf("}", open));
}

test("tokens define the four themes and pass WCAG AA", () => {
  assert.deepEqual(Object.keys(tokens.themes).sort(), [...THEMES].sort());
  assert.deepEqual(checkTokens(tokens), []);
});

test("every pair uses the colours declared for its theme", () => {
  for (const t of ["light", "dark", "kiroween"]) {
    const colours = Object.values(tokens.themes[t].colors);
    assert.ok(tokens.themes[t].pairs.length > 0);
    for (const p of tokens.themes[t].pairs) {
      assert.ok(colours.includes(p.fg) && colours.includes(p.bg), `${t}/${p.name}`);
    }
  }
});

test("CSS defines every colour token for every theme", () => {
  const sel: Record<string, string> = {
    light: ':root[data-theme="light"]',
    dark: ':root[data-theme="dark"]',
    kiroween: ':root[data-theme="kiroween"]',
  };
  for (const [theme, s] of Object.entries(sel)) {
    const body = block(css, s);
    for (const [k, v] of Object.entries(tokens.themes[theme].colors)) {
      assert.ok(body.includes(`--color-${k}: ${v};`), `${theme} lacks --color-${k}`);
    }
  }
  // system follows the OS: light by default, dark inside the media query
  const media = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
  const sysDark = block(media, ':root[data-theme="system"]');
  for (const [k, v] of Object.entries(tokens.themes.dark.colors)) assert.ok(sysDark.includes(`--color-${k}: ${v};`), `system dark lacks ${k}`);
  assert.ok(block(css, ':root[data-theme="system"]').includes("--color-bg: #ffffff;"));
});

test("CSS defines every base token", () => {
  const root = block(css, ":root {");
  for (const [group, values] of Object.entries(tokens.base) as [string, Record<string, string>][]) {
    for (const [k, v] of Object.entries(values)) assert.ok(root.includes(`--${group}-${k}: ${v};`), `--${group}-${k}`);
  }
});

test("prefers-reduced-motion turns motion off", () => {
  const media = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(media, /--motion-base: 0ms/);
  assert.match(media, /animation-duration: 0\.01ms/);
  assert.match(media, /transition-duration: 0\.01ms/);
});

test("init script hash matches the script text and fits the CSP", () => {
  assert.equal(INIT_SCRIPT_HASH, createHash("sha256").update(INIT_SCRIPT, "utf8").digest("base64"));
  const csp = securityHeaders({ path: "/", scriptHashes: [INIT_SCRIPT_HASH] })["Content-Security-Policy"];
  assert.ok(csp.includes(`'sha256-${INIT_SCRIPT_HASH}'`));
});

test("init script applies a stored theme and falls back to system", () => {
  const run = (stored: string | null, throws = false): string => {
    let applied = "";
    const localStorage = { getItem: (k: string) => { if (throws) throw new Error("blocked"); assert.equal(k, THEME_STORAGE_KEY); return stored; } };
    const document = { documentElement: { setAttribute: (_k: string, v: string) => (applied = v) } };
    new Function("localStorage", "document", INIT_SCRIPT)(localStorage, document);
    return applied;
  };
  assert.equal(run("kiroween"), "kiroween");
  assert.equal(run("dark"), "dark");
  assert.equal(run(null), "system");
  assert.equal(run("neon"), "system");
  assert.equal(run(null, true), "system");
});

function runRule(filename: string, node: unknown, type = "Literal"): number {
  let reports = 0;
  const v = noRawHex.create({ filename, report: () => reports++ }) as Record<string, (n: unknown) => void>;
  v[type]?.(node);
  return reports;
}

test("no-raw-hex flags hex colours in components and app only", () => {
  const lit = (value: unknown) => ({ type: "Literal", value });
  assert.equal(runRule("components/Button.tsx", lit("#fff")), 1);
  assert.equal(runRule("app/page.tsx", lit("color: #1d4ed8")), 1);
  assert.equal(runRule("app/page.tsx", { type: "TemplateElement", value: { cooked: "border: 1px solid #00000080" } }, "TemplateElement"), 1);
  assert.equal(runRule("components/Button.tsx", lit("var(--color-text)")), 0);
  assert.equal(runRule("components/Button.tsx", lit("#section")), 0);
  assert.equal(runRule("components/Button.tsx", lit(42)), 0);
  assert.equal(runRule("src/platform/theme/x.ts", lit("#ffffff")), 0);
});
