// Fails if any file under /.kiro is ignored by git (AC-R23.11, AC-R50.3, AC-R49.3).
// Usage: check-kiro-ignored.ts [repoDir]
import { spawnSync } from "node:child_process";
import { join, relative } from "node:path";
import { isMain, walk } from "./lib/files.ts";

/** Returns the ignored paths under .kiro (relative to repoDir). */
export function ignoredKiroFiles(repoDir: string): string[] {
  const files = walk(join(repoDir, ".kiro")).map((p) => relative(repoDir, p).replace(/\\/g, "/"));
  // The directory itself counts too, so a rule such as ".kiro/" is caught for an empty tree.
  const input = [".kiro", ...files].join("\n") + "\n";
  const r = spawnSync("git", ["check-ignore", "--no-index", "--stdin"], { cwd: repoDir, input, encoding: "utf8" });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.stderr}`);
  return r.stdout.split("\n").filter(Boolean);
}

if (isMain(import.meta.url)) {
  const dir = process.argv.slice(2).filter((a) => a !== "--")[0] ?? ".";
  const bad = ignoredKiroFiles(dir);
  for (const p of bad) console.error(`ignored: ${p}`);
  process.exit(bad.length ? 1 : 0);
}
