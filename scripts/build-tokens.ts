// Generates styles/tokens.css from styles/tokens.json (CR1-R17.1 to CR1-R17.3, AC-R34.1). The JSON is the single source:
// tests/unit/theme.test.ts fails when the CSS was not regenerated after an edit.
// Usage: build-tokens.ts [--check]   (--check exits 1 when styles/tokens.css differs from what this would write)
import { readFileSync, writeFileSync } from "node:fs";
import { isMain } from "./lib/files.ts";

export interface ThemeTokens {
  scheme: "light" | "dark";
  colors: Record<string, string>;
  shadows: Record<string, string>;
}
export interface TokenFile {
  base: Record<string, Record<string, string>>;
  aliases: Record<string, string>;
  themes: Record<string, Partial<ThemeTokens> & { follows?: { light: string; dark: string } }>;
}

const HEADER =
  "/* GENERATED from styles/tokens.json by scripts/build-tokens.ts. Do not edit by hand: change the JSON and run\n" +
  "   `node --experimental-strip-types scripts/build-tokens.ts`. AP Visual System v1 (PRD Addendum 01 section 15.2). */\n";

function themeBody(t: Partial<ThemeTokens>, indent: string): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(t.colors ?? {})) lines.push(`${indent}--${k}: ${v};`);
  for (const [k, v] of Object.entries(t.shadows ?? {})) lines.push(`${indent}--${k}: ${v};`);
  lines.push(`${indent}color-scheme: ${t.scheme ?? "light"};`);
  return lines.join("\n");
}

export function renderTokensCss(tokens: TokenFile): string {
  const out: string[] = [HEADER];
  const base: string[] = [];
  for (const [group, values] of Object.entries(tokens.base)) {
    for (const [k, v] of Object.entries(values)) base.push(`  --${group}-${k}: ${v};`);
  }
  // Aliases keep the names the existing styles use until every rule has moved to the v1 names (CR1-R17.3).
  for (const [alias, target] of Object.entries(tokens.aliases)) {
    if (alias !== target) base.push(`  --${alias}: var(--${target});`);
  }
  out.push(`:root {\n${base.join("\n")}\n}\n`);

  const system = tokens.themes.system?.follows;
  for (const [name, t] of Object.entries(tokens.themes)) {
    if (!t.colors) continue;
    const selectors = [`:root[data-theme="${name}"]`];
    if (name === "light") selectors.unshift(":root");
    if (system && system.light === name) selectors.push(':root[data-theme="system"]');
    out.push(`${selectors.join(",\n")} {\n${themeBody(t, "  ")}\n}\n`);
  }
  if (system) {
    const dark = tokens.themes[system.dark];
    if (!dark?.colors) throw new Error(`system follows a theme with no colours: ${system.dark}`);
    out.push(`@media (prefers-color-scheme: dark) {\n  :root[data-theme="system"] {\n${themeBody(dark, "    ")}\n  }\n}\n`);
  }
  return out.join("\n");
}

if (isMain(import.meta.url)) {
  const tokens = JSON.parse(readFileSync("styles/tokens.json", "utf8")) as TokenFile;
  const css = renderTokensCss(tokens);
  if (process.argv.includes("--check")) {
    const current = readFileSync("styles/tokens.css", "utf8");
    if (current !== css) {
      console.error("styles/tokens.css is out of date: run scripts/build-tokens.ts");
      process.exit(1);
    }
    process.exit(0);
  }
  writeFileSync("styles/tokens.css", css);
  console.log("wrote styles/tokens.css");
}
