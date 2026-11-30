// WCAG 2.2 AA contrast check over declared text/background pairs per theme (AC-R23.6, AC-R34.5).
// Token file shape: { "themes": { "<theme>": { "pairs": [ { "name", "fg", "bg", "large"? } ] } } }
// Usage: check-contrast.ts [tokens.json]  (default styles/tokens.json, else tests/fixtures/tokens.json)
import { existsSync, readFileSync } from "node:fs";
import { isMain } from "./lib/files.ts";

export interface Pair {
  name: string;
  fg: string;
  bg: string;
  large?: boolean;
}
export interface Failure {
  theme: string;
  name: string;
  ratio: number;
  required: number;
}
export interface Tokens {
  themes: Record<string, { pairs: Pair[] }>;
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  let h = hex.replace(/^#/, "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`bad colour ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => channel(parseInt(h.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(fg: string, bg: string): number {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

export function checkTokens(tokens: Tokens): Failure[] {
  const out: Failure[] = [];
  for (const [theme, t] of Object.entries(tokens.themes)) {
    for (const p of t.pairs) {
      const required = p.large ? 3 : 4.5;
      const r = ratio(p.fg, p.bg);
      if (r < required) out.push({ theme, name: p.name, ratio: Math.round(r * 100) / 100, required });
    }
  }
  return out;
}

if (isMain(import.meta.url)) {
  const arg = process.argv.slice(2).filter((a) => a !== "--")[0];
  const file = arg ?? (existsSync("styles/tokens.json") ? "styles/tokens.json" : "tests/fixtures/tokens.json");
  if (!existsSync(file)) {
    console.log("check-contrast: no token file yet");
    process.exit(0);
  }
  const fails = checkTokens(JSON.parse(readFileSync(file, "utf8")));
  for (const f of fails) console.error(`${f.theme}/${f.name}: ratio ${f.ratio}, needs ${f.required}`);
  process.exit(fails.length ? 1 : 0);
}
