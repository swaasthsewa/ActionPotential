// Kiro hook H6 Contrast and axe (AC-R17.7, CR1-R9.2): when a style file is saved, recompute every declared text and
// background pair, then run the axe suite at 1440 px and 360 px. Playwright starts next start, so run npm run build first.
// Usage: h6-contrast-and-axe.ts [--dry-run[=<status>]]
import { isMain } from "../lib/files.ts";
import { nodeScript, runHook, type HookContext, type Step } from "./lib.ts";

/** The axe run: Playwright is not a Node script of this repository, so it goes through its npm script. */
export const AXE_STEP: Step = {
  program: "npm",
  args: ["run", "--silent", "test:e2e", "--", "tests/e2e/a11y.spec.ts", "--project=desktop-1440", "--project=mobile-360"],
};

export function h6ContrastAndAxe(ctx: HookContext): number {
  const contrast = ctx.run(nodeScript("scripts/check-contrast.ts")).status;
  if (contrast !== 0) return contrast;
  return ctx.run(AXE_STEP).status;
}

if (isMain(import.meta.url)) runHook(h6ContrastAndAxe);
