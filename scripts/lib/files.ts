import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SKIP = new Set(["node_modules", ".git", ".next", "coverage", "out"]);

/** List files under `dir` (relative to cwd), skipping build output and .git. */
export function walk(dir: string, filter: (p: string) => boolean = () => true): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p, filter));
    else if (filter(p)) out.push(p);
  }
  return out;
}

/** The shared entry-point check (CR1-R9.1). Defined in src/ so the Worker and the MCP server use the same one. */
export { isMain } from "../../src/platform/entry/index.ts";
