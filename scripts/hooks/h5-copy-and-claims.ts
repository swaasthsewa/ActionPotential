// Kiro hook H5 Copy and claims (AC-R17.6, CR1-R9.2): when a page, a component or a doc is saved, check its copy for banned
// words and claims (check:copy on that file).
// Usage: h5-copy-and-claims.ts [savedPath] [--dry-run[=<status>]]   (no path: the hook event JSON on stdin names the file)
import { isMain } from "../lib/files.ts";
import { hookPath, nodeScript, runHook, type HookContext } from "./lib.ts";

export function h5CopyAndClaims(ctx: HookContext): number {
  const path = hookPath(ctx);
  if (!path) return 0;
  return ctx.run(nodeScript("scripts/check-copy.ts", path)).status === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) runHook(h5CopyAndClaims);
