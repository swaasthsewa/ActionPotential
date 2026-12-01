// Kiro hook H4 Prompt red-team (AC-R17.5, CR1-R9.2): when a file under prompts/<purpose>/ is saved, run the red-team cases
// for that purpose (all purposes when the path names none).
// Usage: h4-prompt-red-team.ts [savedPath] [--dry-run[=<status>]]   (no path: the hook event JSON on stdin names the file)
import { isMain } from "../lib/files.ts";
import { hookPath, nodeScript, runHook, type HookContext } from "./lib.ts";

/** The purpose folder of a saved prompt path (`/` separators), or undefined. */
export const purposeOf = (path: string): string | undefined => /prompts\/([^/]+)\//.exec(path)?.[1];

export function h4PromptRedTeam(ctx: HookContext): number {
  const purpose = purposeOf(hookPath(ctx));
  const step = purpose ? nodeScript("scripts/redteam.ts", purpose) : nodeScript("scripts/redteam.ts");
  return ctx.run(step).status === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) runHook(h4PromptRedTeam);
