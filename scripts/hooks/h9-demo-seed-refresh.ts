// Kiro hook H9 Demo seed refresh (AC-R17.11, CR1-R9.2): when a seed file is saved, rebuild the demo Seed, check that its
// sample files parse to the promised counts (demo:refresh), then run the Demo_Action and Seed unit tests.
// Usage: h9-demo-seed-refresh.ts [--dry-run[=<status>]]
import { isMain } from "../lib/files.ts";
import { nodeScript, runHook, type HookContext } from "./lib.ts";

export const SEED_TESTS = ["tests/unit/demo.test.ts", "tests/unit/seed.test.ts"];

export function h9DemoSeedRefresh(ctx: HookContext): number {
  const refresh = ctx.run(nodeScript("seed/refresh.ts")).status;
  if (refresh !== 0) return refresh;
  return ctx.run({ program: "node", args: ["--experimental-strip-types", "--test", ...SEED_TESTS] }).status;
}

if (isMain(import.meta.url)) runHook(h9DemoSeedRefresh);
