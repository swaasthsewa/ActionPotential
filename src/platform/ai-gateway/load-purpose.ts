// Builds a gateway Purpose from prompts/<name>/ (prompt.md, schema.ts, budget.json). Used by tests and the red-team runner.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Fact, Purpose } from "./index.ts";

// any: The output type comes from a schema module loaded at run time, so it cannot be named here.
export async function loadPurpose(promptsRoot: string, name: string): Promise<Purpose<any>> {
  const dir = join(promptsRoot, name);
  const mod = await import(pathToFileURL(join(dir, "schema.ts")).href);
  if (!mod.schema || typeof mod.schema.safeParse !== "function") throw new Error(`${name}/schema.ts must export schema`);
  const budget = JSON.parse(readFileSync(join(dir, "budget.json"), "utf8")) as { maxInputTokens?: number };
  return {
    name,
    systemPrompt: readFileSync(join(dir, "prompt.md"), "utf8"),
    schema: mod.schema,
    maxInputTokens: budget.maxInputTokens,
    facts: mod.facts as ((o: unknown) => Fact[]) | undefined,
    guard: mod.guard,
  };
}
