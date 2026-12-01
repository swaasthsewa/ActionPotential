// Kiro hook H10 Docs page (AC-R17.12, CR1-R9.2): after a spec task finishes, remind the agent to draft or update the feature's
// docs page and the build log. It only prints; it runs nothing.
// Usage: h10-docs-page.ts [--dry-run[=<status>]]
import { isMain } from "../lib/files.ts";
import { runHook, type HookContext } from "./lib.ts";

export const H10_MESSAGE =
  "H10: a task finished. Draft or update docs/<feature>.md for the feature just built (what it does, its limits, troubleshooting), keep the copy plain, and leave it for review. Append a build-log entry in docs/build-log.md.";

export function h10DocsPage(ctx: HookContext): number {
  ctx.log(H10_MESSAGE);
  return 0;
}

if (isMain(import.meta.url)) runHook(h10DocsPage);
