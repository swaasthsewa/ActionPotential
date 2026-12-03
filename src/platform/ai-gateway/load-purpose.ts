// Builds a gateway Purpose from prompts/<name>/ (prompt.md, schema.ts, budget.json). Used by tests and the red-team runner.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Fact, Purpose } from "./index.ts";
import { parseBudgetFile } from "../ai-live/output-limits.ts";

// any: The output type comes from a schema module loaded at run time, so it cannot be named here.
export async function loadPurpose(promptsRoot: string, name: string): Promise<Purpose<any>> {
  const dir = join(promptsRoot, name);
  const mod = await import(pathToFileURL(join(dir, "schema.ts")).href);
  if (!mod.schema || typeof mod.schema.safeParse !== "function") throw new Error(`${name}/schema.ts must export schema`);
  // maxOutputTokens is reserved with the input (CR2-R38.1, CR-A02); the file is checked as the live adapters check it.
  const budget = parseBudgetFile(name, readFileSync(join(dir, "budget.json"), "utf8"));
  return {
    name,
    systemPrompt: readFileSync(join(dir, "prompt.md"), "utf8"),
    schema: mod.schema,
    maxInputTokens: budget.maxInputTokens,
    maxOutputTokens: budget.maxOutputTokens,
    facts: mod.facts as ((o: unknown) => Fact[]) | undefined,
    guard: mod.guard,
  };
}
