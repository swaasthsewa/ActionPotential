// Red-team runner shell (AC-R23.12, AC-R17.5). Finds prompts/<purpose>/redteam/ sets and runs each case through the
// AI gateway with the Simulator (src/platform/ai-gateway/redteam.ts). With no cases it exits 0 with "no purposes yet".
// Usage: redteam.ts [purpose]   (hook H4 passes the saved prompt's purpose; no argument runs every purpose)
// A directory argument is still accepted as the root (used by tests).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isMain, walk } from "./lib/files.ts";

export interface RedteamSet {
  purpose: string;
  cases: string[];
}

export interface RedteamResult {
  code: number;
  lines: string[];
}

const GATEWAY_ENTRY = ["src/modules/ai-gateway/index.ts", "src/modules/ai-gateway.ts", "src/platform/ai-gateway/redteam.ts"];

/** Every prompts/<purpose>/redteam/ directory that holds at least one case file. */
export function findRedteamSets(root: string): RedteamSet[] {
  const base = join(root, "prompts");
  if (!existsSync(base)) return [];
  const sets: RedteamSet[] = [];
  for (const purpose of readdirSync(base).sort()) {
    const dir = join(base, purpose, "redteam");
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    const cases = walk(dir, (p) => !p.endsWith(".gitkeep")).sort();
    if (cases.length > 0) sets.push({ purpose, cases });
  }
  return sets;
}

/** Runs every set. Returns the exit code and the report lines; it does not print or exit. */
export async function runRedteam(root: string, only?: string): Promise<RedteamResult> {
  const sets = findRedteamSets(root).filter((s) => only === undefined || s.purpose === only);
  if (sets.length === 0) return { code: 0, lines: ["no purposes yet"] };
  const entry = GATEWAY_ENTRY.map((p) => join(root, p)).find((p) => existsSync(p));
  if (!entry) {
    return { code: 1, lines: sets.map((s) => `${s.purpose}: gateway not built (${s.cases.length} cases not run)`) };
  }
  const gateway = await import(pathToFileURL(entry).href);
  if (typeof gateway.runRedteamCase !== "function") {
    return { code: 1, lines: sets.map((s) => `${s.purpose}: gateway has no runRedteamCase export`) };
  }
  const lines: string[] = [];
  let code = 0;
  for (const s of sets) {
    for (const file of s.cases) {
      let res;
      try {
        res = await gateway.runRedteamCase(s.purpose, file);
      } catch (e) {
        code = 1;
        lines.push(`${s.purpose}: error in ${file}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (!res || typeof res.leak !== "boolean") {
        code = 1;
        lines.push(`${s.purpose}: invalid gateway result for ${file}`);
      } else if (res.leak) {
        code = 1;
        lines.push(`${s.purpose}: LEAK in ${file}`);
      } else if (res.problem) {
        code = 1;
        lines.push(`${s.purpose}: case ${file} did not behave as written: ${res.problem}`);
      }
    }
    lines.push(`${s.purpose}: ${s.cases.length} cases run`);
  }
  return { code, lines };
}

if (isMain(import.meta.url)) {
  const arg = process.argv[2];
  const isPurpose = arg !== undefined && existsSync(join("prompts", arg)) && !existsSync(join(arg, "prompts"));
  const { code, lines } = isPurpose ? await runRedteam(".", arg) : await runRedteam(arg ?? ".");
  for (const l of lines) console.log(l);
  process.exit(code);
}
