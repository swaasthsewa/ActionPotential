// Stylesheet checks for AP Visual System v1 (CR-01 tasks 12.3 and 13.1): CR1-R17.2, CR1-R17.5, CR1-R18.1, CR1-R18.2, CR1-R18.5,
// AC-R34.1, AC-R34.6. Every stylesheet under styles/, app/ and components/ is parsed into rules, so the checks are about real
// declarations rather than substrings: no raw colour outside the generated tokens, every custom property defined, 44 px
// targets, colour-mix fallbacks, the accent-ink rule, and self-hosted fonts that exist and are licensed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { securityHeaders } from "../../src/platform/security/headers.ts";
import { toPosix } from "./posix-path.ts";

interface Rule {
  kind: "rule";
  selectors: string[];
  decls: [string, string][];
}
interface AtBlock {
  kind: "at";
  prelude: string;
  /** Declarations of a declaration at-rule such as @font-face or @page. */
  decls: [string, string][];
  children: Node[];
}
type Node = Rule | AtBlock;

/** Splits on the commas that are not inside parentheses, as in `:where(.a, .b) c, .d`. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = "";
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === sep && depth === 0 && !quote) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim().replace(/\s+/g, " ")).filter((s) => s !== "");
}

function declarations(body: string): [string, string][] {
  return splitTop(body, ";").map((d) => {
    const c = d.indexOf(":");
    assert.ok(c > 0, `bad declaration "${d}"`);
    return [d.slice(0, c).trim().toLowerCase(), d.slice(c + 1).trim()] as [string, string];
  });
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

/** Parses plain CSS: rules, nested at-rule blocks, and declaration at-rules (@font-face, @page). Throws on bad nesting. */
function parseCss(source: string, file: string): Node[] {
  const text = stripComments(source);
  let i = 0;
  function block(): Node[] {
    const nodes: Node[] = [];
    let start = i;
    while (i < text.length) {
      const c = text[i];
      if (c === "{") {
        const prelude = text.slice(start, i).trim().replace(/\s+/g, " ");
        assert.ok(prelude.length > 0, `${file}: empty selector at offset ${i}`);
        i++;
        const close = text.indexOf("}", i);
        const nextOpen = text.indexOf("{", i);
        const flat = close >= 0 && (nextOpen < 0 || close < nextOpen);
        if (prelude.startsWith("@")) {
          if (flat) {
            nodes.push({ kind: "at", prelude, decls: declarations(text.slice(i, close)), children: [] });
            i = close + 1;
          } else {
            nodes.push({ kind: "at", prelude, decls: [], children: block() });
          }
        } else {
          assert.ok(flat, `${file}: nested or unclosed block inside ${prelude}`);
          nodes.push({ kind: "rule", selectors: splitTop(prelude, ","), decls: declarations(text.slice(i, close)) });
          i = close + 1;
        }
        start = i;
      } else if (c === "}") {
        i++;
        return nodes;
      } else {
        i++;
      }
    }
    assert.equal(text.slice(start).trim(), "", `${file}: text after the last rule`);
    return nodes;
  }
  return block();
}

function rules(nodes: Node[]): Rule[] {
  return nodes.flatMap((n) => (n.kind === "rule" ? [n] : rules(n.children)));
}
function atBlocks(nodes: Node[]): AtBlock[] {
  return nodes.flatMap((n) => (n.kind === "at" ? [n, ...atBlocks(n.children)] : []));
}

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".css"))
    .map((d) => toPosix(join(d.parentPath, d.name)))
    .sort();
}

const TOKENS = "styles/tokens.css";
const FILES = [...cssFiles("styles"), ...cssFiles("app"), ...cssFiles("components")];
const SOURCES = new Map(FILES.map((f) => [f, readFileSync(f, "utf8")]));
const PARSED = new Map(FILES.map((f) => [f, parseCss(SOURCES.get(f) ?? "", f)]));
const OWN = FILES.filter((f) => f !== TOKENS);
const tokensCss = SOURCES.get(TOKENS) ?? "";

/** Custom properties set on :root in tokens.css (the first, theme-independent block), as raw values. */
const BASE_TOKENS = new Map(
  rules(PARSED.get(TOKENS) ?? [])
    .filter((r) => r.selectors.includes(":root"))
    .flatMap((r) => r.decls)
    .filter(([p]) => p.startsWith("--")),
);

/** A length in px: "44px", "2.75rem", or a var() of a base token that resolves to one. */
function px(value: string): number {
  const v = value.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) {
    const target = BASE_TOKENS.get(ref[1]);
    assert.ok(target, `${ref[1]} is not a base token`);
    return px(target);
  }
  const m = /^(\d+(?:\.\d+)?)(px|rem)$/.exec(v);
  assert.ok(m, `not a length: ${v}`);
  return m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1]);
}

/** The rule for exactly `selector`, else the first rule whose selector list includes it. */
function ruleFor(file: string, selector: string): Rule {
  const all = rules(PARSED.get(file) ?? []);
  const r = all.find((x) => x.selectors.length === 1 && x.selectors[0] === selector) ?? all.find((x) => x.selectors.includes(selector));
  assert.ok(r, `${file} has no rule for ${selector}`);
  return r;
}
const decl = (r: Rule, prop: string) => [...r.decls].reverse().find(([p]) => p === prop)?.[1];

test("every stylesheet parses into valid rules", () => {
  assert.ok(FILES.includes("styles/base.css") && FILES.includes("styles/components.css") && FILES.includes("app/auth.css"));
  for (const f of FILES) assert.ok(PARSED.get(f), f);
});

test("no raw colour value outside styles/tokens.css (CR1-R17.2): no hex, rgb(), hsl() or named colour", () => {
  const named = /(^|[\s,(])(white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|silver)(?=$|[\s,)])/i;
  const colourProp = /(color|background|fill|stroke|border|outline|shadow)/;
  for (const f of OWN) {
    for (const r of [...rules(PARSED.get(f) ?? []), ...atBlocks(PARSED.get(f) ?? [])]) {
      for (const [prop, raw] of r.decls) {
        // url() holds file names (the @font-face sources), never a colour.
        const value = raw.replace(/url\([^)]*\)/g, "url()");
        const where = `${f} ${"selectors" in r ? r.selectors.join(", ") : r.prelude} { ${prop}: ${raw} }`;
        assert.ok(!/#[0-9a-f]{3,8}\b/i.test(value), `raw hex colour in ${where}`);
        assert.ok(!/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i.test(value), `raw colour function in ${where}`);
        if (colourProp.test(prop)) assert.ok(!named.test(value), `named colour in ${where}`);
      }
    }
  }
});

test("every var(--x) is defined in tokens.css, set by another stylesheet, or a known runtime property", () => {
  // Set by scripts through the CSSOM: the parallax pointer offset, the X-ray curtain, the ledger sweep step, and the measured
  // top bar height (components/shell/bar-clearance.tsx, BAR_HEIGHT_VAR in src/platform/ui/bar.ts).
  const RUNTIME = new Set(["--px", "--py", "--xray", "--sweep-step", "--ap-bar-h"]);
  const defined = new Set<string>(RUNTIME);
  for (const f of FILES) {
    for (const r of rules(PARSED.get(f) ?? [])) for (const [p] of r.decls) if (p.startsWith("--")) defined.add(p);
  }
  for (const f of OWN) {
    for (const m of stripComments(SOURCES.get(f) ?? "").matchAll(/var\(\s*(--[\w-]+)/g)) {
      assert.ok(defined.has(m[1]), `${f} uses ${m[1]}, which nothing defines`);
    }
  }
});

test("the old --color-* aliases are not used by the restyled stylesheets (CR1-R17.3)", () => {
  for (const f of ["styles/base.css", "styles/components.css", "app/auth.css", "components/shell.css", "components/public.css", "components/review-screens.css", "components/docs.css"]) {
    assert.ok(!/var\(--(color-[\w-]+|font-sans)\)/.test(stripComments(SOURCES.get(f) ?? "")), `${f} still uses an old alias`);
  }
});

test("buttons, chips and inputs are at least 44 px high and wide (CR1-R18.2, AC-R34.6)", () => {
  assert.equal(px("var(--layout-target)"), 44);
  for (const sel of [".btn", ".chip"]) {
    const r = ruleFor("styles/components.css", sel);
    assert.ok(px(decl(r, "min-height") ?? "0px") >= 44, `${sel} min-height`);
    assert.ok(px(decl(r, "min-width") ?? "0px") >= 44, `${sel} min-width`);
  }
  const inputs = rules(PARSED.get("styles/components.css") ?? []).find((r) => r.selectors.some((s) => s.startsWith(":where(") && s.includes("textarea") && !s.includes(":focus")));
  assert.ok(inputs, "the input rule");
  assert.ok(px(decl(inputs, "min-height") ?? "0px") >= 44, "inputs, selects and textareas");
  assert.equal(decl(inputs, "border"), "2px solid var(--field-line)", "fields use the 3:1 field border");
  const file = rules(PARSED.get("styles/components.css") ?? []).find((r) => r.selectors.includes(':where(input[type="file"])'));
  assert.ok(file && px(decl(file, "min-height") ?? "0px") >= 44, "file inputs");
  // The legacy hooks the pages use.
  const legacy = ruleFor("app/auth.css", ".app-button");
  assert.ok(legacy.selectors.includes(".auth-form button") && legacy.selectors.includes(".app-card button"));
  assert.ok(px(decl(legacy, "min-height") ?? "0px") >= 44, ".app-button");
  assert.ok(px(decl(ruleFor("components/public.css", ".public-tick"), "min-height") ?? "0px") >= 44, ".public-tick");
  // Expo Mode moved to its page stylesheet in CR-01 task 40.1 (D6: 48 px tag buttons, CR1-R43.1).
  assert.ok(px(decl(ruleFor("styles/pages/expo.css", ".expo-tag"), "min-height") ?? "0px") >= 48, "Expo tags are 48 px or more");
  assert.ok(px(decl(ruleFor("styles/pages/expo.css", ".expo-shutter"), "min-height") ?? "0px") >= 48, "Expo shutter");
  assert.ok(px(decl(ruleFor("app/auth.css", ".app-page summary"), "min-height") ?? "0px") >= 44, "summaries");
  // No rule anywhere lowers a button, chip or input below 44 px.
  for (const f of OWN) {
    for (const r of rules(PARSED.get(f) ?? [])) {
      const h = decl(r, "min-height");
      if (!h || !r.selectors.some((s) => /\.(btn|chip|app-button)\b|\bbutton\b|\binput\b|select|textarea/.test(s))) continue;
      if (/^(var\(--layout-target\)|\d+(\.\d+)?(px|rem))$/.test(h)) assert.ok(px(h) >= 44 || r.selectors.every((s) => s.includes("::file-selector-button")), `${f} ${r.selectors.join(", ")}: min-height ${h}`);
    }
  }
});

test("the components of Addendum 15.3 are defined (CR1-R18.1)", () => {
  const all = new Set(OWN.flatMap((f) => rules(PARSED.get(f) ?? []).flatMap((r) => r.selectors)));
  const base = ["*", ".ap-wrap", ".ap-narrow", ".muted", ".small", ".mono", ".kicker", ".display", ".visually-hidden", ".grid", ".grid2", ".grid3", ".grid4", ".flex", ".flex-wrap", ".flex-between", ":focus-visible"];
  const components = [".card", ".seam-card", ".card.pad", ".card.pad-lg", ".card.tint-bg2", ".card.tint-glass", ".card.tint-leaf", ".card.tint-sun", ".card.tint-coral", ".card.tint-plum", ".pill", ".pill.coral", ".pill.leaf", ".pill.sun", ".pill.glass", ".pill.plum", ".pill.solid", ".btn", ".btn.primary", ".btn.plum", ".btn.leaf", ".btn.line", ".btn.sm", ".btn:disabled", ".chip", '.chip[aria-pressed="true"]', ".chip.on", ".field", ".sim-tag", ".kpi", ".kpi-value", ".kpi-label", ".stack", ".cluster"];
  for (const s of [...base, ...components]) assert.ok(all.has(s), `missing ${s}`);
  assert.equal(decl(ruleFor("styles/components.css", ".btn.plum"), "color"), "var(--on-plum)");
});

test("base layer: body, headings, focus ring, page wrap and grid breakpoints follow Addendum 15.2 and 15.3", () => {
  const b = (sel: string) => ruleFor("styles/base.css", sel);
  const body = b("body");
  assert.equal(decl(body, "background"), "var(--bg)");
  assert.equal(decl(body, "color"), "var(--ink)");
  assert.equal(decl(body, "font-family"), "var(--font-body)");
  assert.equal(px(BASE_TOKENS.get("--type-size-base") ?? "0px"), 15.5);
  assert.equal(decl(body, "line-height"), "var(--type-line-base)");
  assert.equal(decl(body, "overflow-x"), "clip", "nothing scrolls sideways, without breaking position: sticky");
  assert.equal(decl(b("h1"), "font-size"), "var(--type-h1)");
  assert.equal(decl(b("h2"), "font-size"), "var(--type-h2)");
  assert.equal(decl(b("h3"), "font-size"), "var(--type-h3)");
  const headings = b(".display");
  assert.ok(["h1", "h2", "h3"].every((h) => headings.selectors.includes(h)));
  assert.equal(decl(headings, "font-family"), "var(--font-display)");
  assert.equal(decl(headings, "font-weight"), "800");
  const focus = b(":focus-visible");
  assert.equal(decl(focus, "outline"), "3px solid var(--accent-deep)");
  assert.equal(decl(focus, "outline-offset"), "2px");
  const wrap = b(".ap-wrap");
  assert.equal(decl(wrap, "width"), "min(var(--layout-wrap), 94vw)");
  assert.equal(decl(wrap, "padding"), "96px 0 88px");
  assert.equal(decl(b(".ap-narrow"), "max-width"), "var(--layout-column)");
  const media = atBlocks(PARSED.get("styles/base.css") ?? []);
  const at = (q: string) => rules(media.find((m) => m.prelude === `@media (max-width: ${q})`)?.children ?? []);
  assert.equal(decl(at("980px").find((r) => r.selectors.includes(".ap-wrap")) ?? { kind: "rule", selectors: [], decls: [] }, "padding-top"), "130px");
  const four = at("960px").find((r) => r.selectors.includes(".grid4"));
  assert.ok(four && decl(four, "grid-template-columns")?.startsWith("repeat(2,"), "4 columns become 2 below 960 px");
  const one = at("720px").find((r) => ["grid2", "grid3", "grid4"].every((g) => r.selectors.includes(`.${g}`)));
  assert.ok(one && decl(one, "grid-template-columns") === "minmax(0, 1fr)", "all grids become 1 column below 720 px");
});

test("color-mix() always follows a plain fallback for the same property", () => {
  for (const f of OWN) {
    for (const r of rules(PARSED.get(f) ?? [])) {
      r.decls.forEach(([p, v], i) => {
        if (!v.includes("color-mix(")) return;
        assert.ok(r.decls.slice(0, i).some(([q, w]) => q === p && !w.includes("color-mix(")), `${f} ${r.selectors.join(", ")}: ${p} has no fallback`);
      });
    }
  }
});

test("text on an --accent fill is --accent-ink", () => {
  for (const f of OWN) {
    for (const r of rules(PARSED.get(f) ?? [])) {
      const bg = decl(r, "background") ?? decl(r, "background-color");
      if (bg !== "var(--accent)") continue;
      if (decl(r, "content") !== undefined) continue; // a decorative pseudo-element carries no text
      assert.equal(decl(r, "color"), "var(--accent-ink)", `${f} ${r.selectors.join(", ")}`);
    }
  }
});

test("the booth QR stays dark on light in every theme and the poster prints (AC-R2.2b)", () => {
  assert.equal(decl(ruleFor("components/public.css", ".poster-qr-dark"), "fill"), "var(--qr-dark)");
  assert.equal(decl(ruleFor("components/public.css", ".poster-qr-light"), "fill"), "var(--qr-light)");
  for (const t of ["light", "dark", "kiroween"]) {
    const sel = t === "light" ? ':root[data-theme="light"]' : `:root[data-theme="${t}"]`;
    const r = rules(PARSED.get(TOKENS) ?? []).find((x) => x.selectors.includes(sel));
    assert.ok(r, sel);
    assert.equal(decl(r, "--qr-dark"), "#000000");
    assert.equal(decl(r, "--qr-light"), "#FFFFFF");
  }
  const print = atBlocks(PARSED.get("components/public.css") ?? []).find((a) => a.prelude === "@media print");
  assert.ok(print, "@media print");
  const qr = rules(print.children).find((r) => r.selectors.includes(".poster-qr"));
  assert.equal(qr && decl(qr, "print-color-adjust"), "exact");
  assert.equal(decl(ruleFor("components/public.css", ".public-trap"), "position"), "absolute", "the honeypot stays off-screen");
});

const FONT_FILES: [family: string, weight: string][] = [
  ["Baloo 2", "800"],
  ["Nunito", "400"],
  ["Nunito", "600"],
  ["Nunito", "700"],
  ["Nunito", "800"],
  ["Nunito", "900"],
];

test("@font-face rules point to self-hosted WOFF2 files that exist, with swap and a unicode-range (CR1-R17.5)", () => {
  const faces = atBlocks(PARSED.get("styles/base.css") ?? []).filter((a) => a.prelude === "@font-face");
  assert.equal(faces.length, FONT_FILES.length * 2, "Latin and Latin Extended for each family and weight");
  const seen = new Set<string>();
  for (const f of faces) {
    const get = (p: string) => f.decls.find(([q]) => q === p)?.[1] ?? "";
    const src = get("src");
    const m = /^url\("(\/fonts\/[\w.-]+\.woff2)"\) format\("woff2"\)$/.exec(src);
    assert.ok(m, `same-origin WOFF2 source: ${src}`);
    assert.ok(existsSync(join("public", m[1])), `${m[1]} exists in public/`);
    assert.equal(get("font-display"), "swap");
    assert.ok(/^U\+/.test(get("unicode-range")), "unicode-range");
    const subset = m[1].includes("latin-ext") ? "latin-ext" : "latin";
    assert.ok(get("unicode-range").startsWith(subset === "latin" ? "U+0000-00FF" : "U+0100-02BA"), `${m[1]} range matches its subset`);
    assert.ok(m[1].includes(`-${get("font-weight")}-`), `${m[1]} weight ${get("font-weight")}`);
    seen.add(`${get("font-family").replace(/"/g, "")} ${get("font-weight")} ${subset}`);
  }
  for (const [family, weight] of FONT_FILES) {
    for (const subset of ["latin", "latin-ext"]) assert.ok(seen.has(`${family} ${weight} ${subset}`), `${family} ${weight} ${subset}`);
  }
  // The font stacks name the self-hosted families first after ui-rounded, with system fallbacks (Addendum 15.2).
  assert.match(BASE_TOKENS.get("--font-display") ?? "", /^ui-rounded, 'Baloo 2', 'Nunito', .*sans-serif$/);
  assert.match(BASE_TOKENS.get("--font-body") ?? "", /^'Nunito', .*sans-serif$/);
});

test("no stylesheet loads anything from another origin, and the CSP allows fonts from 'self' only", () => {
  for (const f of FILES) {
    const text = stripComments(SOURCES.get(f) ?? "");
    assert.ok(!/@import\b/.test(text), `${f} has no @import`);
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)/g)) assert.ok(!/^(https?:)?\/\//i.test(m[1]), `${f} loads ${m[1]}`);
  }
  const csp = securityHeaders({ path: "/" })["Content-Security-Policy"];
  const directives = new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(directives.get("default-src"), ["'self'"]);
  const fonts = directives.get("font-src");
  assert.ok(fonts === undefined || (fonts.length === 1 && fonts[0] === "'self'"), "font-src falls back to default-src 'self'");
});

test("the fonts are listed with their licence (CR1-R17.5)", () => {
  const ofl = readFileSync("public/fonts/OFL.txt", "utf8");
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(ofl, /Copyright 2019 The Baloo 2 Project Authors/);
  assert.match(ofl, /Copyright 2014 The Nunito Project Authors/);
  const notices = readFileSync("THIRD_PARTY_NOTICES.md", "utf8");
  for (const s of ["Baloo 2", "Nunito", "SIL Open Font License 1.1", "public/fonts/OFL.txt"]) assert.ok(notices.includes(s), s);
  const shipped = readdirSync("public/fonts").filter((n) => n.endsWith(".woff2"));
  assert.equal(shipped.length, FONT_FILES.length * 2, "only the files the @font-face rules use are shipped");
  assert.ok(!tokensCss.includes("fonts.googleapis") && !tokensCss.includes("fonts.gstatic"));
});

test("a button-styled link inside a status keeps its own colours (Wave 1 gate, axe color-contrast)", () => {
  const css = readFileSync("app/auth.css", "utf8");
  assert.match(css, /\.app-status a:not\(\.app-button\):not\(\.btn\) \{\s*color: inherit;/);
  assert.doesNotMatch(css, /\.app-status a \{\s*color: inherit;/);
});

// CR-02 W3-L7 (CR2-R41.1, CR-U07): bare summary and select elements get the 44 px target.
test("summary and select have the 44 px touch target in base.css", () => {
  const css = readFileSync(new URL("../../styles/base.css", import.meta.url), "utf8");
  for (const el of ["summary", "select"]) {
    const block = new RegExp(`:where\\(${el}\\) \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    assert.match(block, /min-height: var\(--layout-target\);/, el);
  }
  assert.match(readFileSync(new URL("../../styles/tokens.css", import.meta.url), "utf8"), /--layout-target: 44px;/);
});
