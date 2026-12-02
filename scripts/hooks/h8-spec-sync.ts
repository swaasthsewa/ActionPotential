// Kiro hook H8 Spec sync (AC-R17.10, CR1-R9.2): when the requirements file is saved, report the tasks and tests that cite
// each changed requirement id (spec:sync).
// Usage: h8-spec-sync.ts [--dry-run[=<status>]]
import { isMain } from "../lib/files.ts";
import { nodeScript, runHook, type HookContext } from "./lib.ts";

export function h8SpecSync(ctx: HookContext): number {
  return ctx.run(nodeScript("scripts/spec-sync.ts")).status;
}

if (isMain(import.meta.url)) runHook(h8SpecSync);
