import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkTokens, composite } from "../../scripts/check-contrast.ts";
import { renderTokensCss } from "../../scripts/build-tokens.ts";
import {
  INIT_SCRIPT,
  INIT_SCRIPT_HASH,
  MOTION_LEVELS,
  MOTION_STORAGE_KEY,
  SANDBOX_COOKIE,
  THEMES,
  THEME_STORAGE_KEY,
} from "../../src/platform/theme/init-script.ts";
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

test("tokens define the four themes and pass WCAG AA (text 4.5:1, large text and UI parts 3:1)", () => {
  assert.deepEqual(Object.keys(tokens.themes).sort(), [...THEMES].sort());
  assert.deepEqual(checkTokens(tokens), []);
});

test("every pair uses the colours declared for its theme, and a translucent one says what it is drawn over", () => {
  for (const t of ["light", "dark", "kiroween"]) {
    const colours = Object.values(tokens.themes[t].colors);
    assert.ok(tokens.themes[t].pairs.length >= 20, `${t} declares its text pairs`);
    for (const p of tokens.themes[t].pairs) {
      assert.ok(colours.includes(p.fg) && colours.includes(p.bg), `${t}/${p.name}`);
      if (p.bg.startsWith("rgba")) assert.ok(colours.includes(p.over), `${t}/${p.name} is composited over a theme colour`);
    }
  }
});

test("a translucent background is composited before the ratio is taken", () => {
  assert.equal(composite("rgba(255, 255, 255, .5)", "#000000"), "#808080");
  assert.equal(composite("#123456"), "#123456");
  assert.throws(() => composite("rgba(0, 0, 0, .5)"), /needs an "over" colour/);
});

test("styles/tokens.css is exactly what scripts/build-tokens.ts writes from styles/tokens.json", () => {
  assert.equal(css, renderTokensCss(tokens), "run node --experimental-strip-types scripts/build-tokens.ts");
});

test("the three themes hold the AP Visual System v1 values (Addendum 15.2)", () => {
  const spot: Record<string, Record<string, string>> = {
    light: { bg: "#FFF8EC", ink: "#3B2E4A", accent: "#FF7A59", "accent-deep": "#C0391A", spark: "#C0391A", seam: "#9CCBDE" },
    dark: { bg: "#14101B", ink: "#F7F2FA", accent: "#FF8C6E", "accent-bg": "rgba(255, 122, 89, .18)", spark: "#FF8C6E", seam: "#629DB6" },
    kiroween: { bg: "#0B0713", ink: "#EFE9FF", accent: "#FF7A1A", "glass-deep": "#B6FF3B", spark: "#B6FF3B", seam: "#8F7FC0" },
  };
  for (const [theme, values] of Object.entries(spot)) {
    const body = block(css, `:root[data-theme="${theme}"]`);
    for (const [k, v] of Object.entries(values)) assert.ok(body.includes(`--${k}: ${v};`), `${theme} --${k}`);
  }
  // system follows the OS: the light values by default, the dark values inside the media query.
  assert.ok(block(css, ':root[data-theme="system"]').includes("--bg: #FFF8EC;"));
  const media = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
  assert.ok(block(media, ':root[data-theme="system"]').includes("--bg: #14101B;"));
});

test("the old token names stay as aliases of the v1 names (CR1-R17.3)", () => {
  const root = block(css, ":root {");
  for (const [alias, target] of Object.entries(tokens.aliases as Record<string, string>)) {
    if (alias !== target) assert.ok(root.includes(`--${alias}: var(--${target});`), `--${alias}`);
  }
  for (const old of ["color-bg", "color-text", "color-text-muted", "color-accent", "color-border", "color-focus", "color-spark"]) {
    assert.ok(root.includes(`--${old}:`), `--${old} is still defined`);
  }
});

test("CSS defines every base token", () => {
  const root = block(css, ":root {");
  for (const [group, values] of Object.entries(tokens.base) as [string, Record<string, string>][]) {
    for (const [k, v] of Object.entries(values)) assert.ok(root.includes(`--${group}-${k}: ${v};`), `--${group}-${k}`);
  }
});

test("init script hash matches the script text and fits the CSP", () => {
  assert.equal(INIT_SCRIPT_HASH, createHash("sha256").update(INIT_SCRIPT, "utf8").digest("base64"));
  const csp = securityHeaders({ path: "/", scriptHashes: [INIT_SCRIPT_HASH] })["Content-Security-Policy"];
  assert.ok(csp.includes(`'sha256-${INIT_SCRIPT_HASH}'`));
});

interface InitEnv {
  theme?: string | null;
  motion?: string | null;
  /** true: matchMedia reports reduced motion; "throws": matchMedia throws; "missing": matchMedia is not defined. */
  reduced?: boolean | "throws" | "missing";
  cookie?: string | "throws";
  /** Every localStorage read throws, as in a browser with storage blocked. */
  blocked?: boolean;
}

/** Runs INIT_SCRIPT against fake browser globals and returns the attributes it set on <html>. */
function runInit(env: InitEnv = {}): Record<string, string> {
  const attrs: Record<string, string> = {};
  const stored: Record<string, string | null | undefined> = { [THEME_STORAGE_KEY]: env.theme, [MOTION_STORAGE_KEY]: env.motion };
  const localStorage = {
    getItem: (k: string) => {
      if (env.blocked) throw new Error("blocked");
      assert.ok(k === THEME_STORAGE_KEY || k === MOTION_STORAGE_KEY, `unexpected key ${k}`);
      return stored[k] ?? null;
    },
  };
  const document = {
    documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) },
    get cookie(): string {
      if (env.cookie === "throws") throw new Error("cookies blocked");
      return env.cookie ?? "";
    },
  };
  const matchMedia = (q: string) => {
    if (env.reduced === "throws") throw new Error("no matchMedia");
    assert.equal(q, "(prefers-reduced-motion: reduce)");
    return { matches: env.reduced === true };
  };
  const names = env.reduced === "missing" ? ["localStorage", "document"] : ["localStorage", "document", "matchMedia"];
  assert.doesNotThrow(() => new Function(...names, INIT_SCRIPT)(localStorage, document, matchMedia));
  return attrs;
}

test("init script applies a stored theme and falls back to system", () => {
  assert.equal(runInit({ theme: "kiroween" })["data-theme"], "kiroween");
  assert.equal(runInit({ theme: "dark" })["data-theme"], "dark");
  assert.equal(runInit({ theme: null })["data-theme"], "system");
  assert.equal(runInit({ theme: "neon" })["data-theme"], "system");
  assert.equal(runInit({ theme: null, blocked: true })["data-theme"], "system");
  for (const t of THEMES) assert.equal(runInit({ theme: t })["data-theme"], t);
});

test("init script applies a stored motion level and marks it as chosen, whatever the OS asks (CR1-R21.1, AC-R34.7)", () => {
  for (const m of MOTION_LEVELS) {
    for (const reduced of [false, true]) {
      const attrs = runInit({ motion: m, reduced });
      assert.equal(attrs["data-motion"], m, `stored ${m}, reduced ${reduced}`);
      assert.equal(attrs["data-motion-chosen"], "", `stored ${m} is a choice`);
    }
  }
  // Full stored on a reduced-motion device stays full, because the choice wins over the OS setting.
  assert.equal(runInit({ motion: "full", reduced: true })["data-motion"], "full");
});

test("with no stored motion level the default is full, or off under prefers-reduced-motion, and nothing is marked chosen (CR1-R21.2)", () => {
  for (const motion of [null, undefined, "", "fast", "FULL", "none"]) {
    const plain = runInit({ motion });
    assert.equal(plain["data-motion"], "full", `stored ${String(motion)}`);
    assert.equal("data-motion-chosen" in plain, false);
    const reduced = runInit({ motion, reduced: true });
    assert.equal(reduced["data-motion"], "off", `stored ${String(motion)} under reduced motion`);
    assert.equal("data-motion-chosen" in reduced, false);
  }
  // A broken or missing matchMedia gives the default, not an error.
  assert.equal(runInit({ reduced: "throws" })["data-motion"], "full");
  assert.equal(runInit({ reduced: "missing" })["data-motion"], "full");
});

test("init script survives blocked storage: system theme, OS motion default, no chosen flag", () => {
  const plain = runInit({ blocked: true, theme: "dark", motion: "calm" });
  assert.deepEqual(plain, { "data-theme": "system", "data-motion": "full" });
  const reduced = runInit({ blocked: true, motion: "full", reduced: true });
  assert.deepEqual(reduced, { "data-theme": "system", "data-motion": "off" });
});

test("init script sets data-sandbox only when the ap_sandbox=1 cookie is present (AC-R34.15)", () => {
  assert.equal(SANDBOX_COOKIE, "ap_sandbox");
  for (const cookie of ["ap_sandbox=1", "a=b; ap_sandbox=1", "ap_sandbox=1; a=b", "x=1;ap_sandbox=1"]) {
    assert.equal(runInit({ cookie })["data-sandbox"], "1", cookie);
  }
  for (const cookie of ["", "ap_sandbox=0", "ap_sandbox=10", "ap_sandbox=", "xap_sandbox=1", "ap_sandbox_old=1", "a=ap_sandbox=1"]) {
    assert.equal("data-sandbox" in runInit({ cookie }), false, cookie);
  }
  assert.equal("data-sandbox" in runInit({ cookie: "throws" }), false);
  // A throwing cookie getter does not stop the theme and motion attributes.
  assert.deepEqual(runInit({ cookie: "throws", theme: "dark", motion: "calm" }), { "data-theme": "dark", "data-motion": "calm", "data-motion-chosen": "" });
});

test("init script is small, self-contained and safe inside a script tag", () => {
  assert.ok(INIT_SCRIPT.length < 1024, `${INIT_SCRIPT.length} characters`);
  assert.doesNotMatch(INIT_SCRIPT, /<\/script|<!--|import|require|fetch|eval/i);
  assert.match(INIT_SCRIPT, /^\(function\(\)\{.*\}\)\(\);$/s);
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
