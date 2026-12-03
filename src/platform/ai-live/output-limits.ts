// Per-purpose output limits for the live adapters (CR-02 W3-L4, CR2-R38.1, CR-A02). Each prompts/<purpose>/budget.json holds
// `maxOutputTokens`; the AI Gateway reserves it with the input (src/platform/ai-gateway), and the Bedrock adapter sends it as the
// call's `maxTokens`, so a reply can never spend more than was reserved.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A purpose's budget.json as the live adapters read it. */
export interface PurposeBudgetFile {
  version?: number;
  maxInputTokens: number;
  maxOutputTokens: number;
}

/** The largest output any purpose may ask for; Claude Haiku 4.5 allows more, but no purpose here needs it. */
export const MAX_OUTPUT_TOKENS = 8192;

const isTokens = (v: unknown, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= max;

/**
 * Parses one budget.json. Throws with the purpose and the field when `maxInputTokens` or `maxOutputTokens` is missing or not a
 * whole number from 1 to its ceiling, so a broken file stops the process at start instead of reserving nothing.
 */
export function parseBudgetFile(purpose: string, text: string): PurposeBudgetFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(`prompts/${purpose}/budget.json is not valid JSON`);
  }
  const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  if (!isTokens(o.maxInputTokens, 200_000)) throw new Error(`prompts/${purpose}/budget.json needs maxInputTokens, a whole number from 1 to 200000`);
  if (!isTokens(o.maxOutputTokens, MAX_OUTPUT_TOKENS)) throw new Error(`prompts/${purpose}/budget.json needs maxOutputTokens, a whole number from 1 to ${MAX_OUTPUT_TOKENS}`);
  return { ...(typeof o.version === "number" ? { version: o.version } : {}), maxInputTokens: o.maxInputTokens, maxOutputTokens: o.maxOutputTokens };
}

/** Reads every prompts/<purpose>/budget.json under `promptsRoot`. Folders without the file are skipped. */
export function readBudgetFiles(promptsRoot: string): Record<string, PurposeBudgetFile> {
  const out: Record<string, PurposeBudgetFile> = {};
  for (const e of readdirSync(promptsRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const file = join(promptsRoot, e.name, "budget.json");
    if (!existsSync(file)) continue;
    out[e.name] = parseBudgetFile(e.name, readFileSync(file, "utf8"));
  }
  return out;
}

/** The `maxOutputTokens` of each purpose under `promptsRoot`, for BedrockOptions.outputLimits. */
export function readOutputLimits(promptsRoot: string): Record<string, number> {
  return Object.fromEntries(Object.entries(readBudgetFiles(promptsRoot)).map(([k, b]) => [k, b.maxOutputTokens]));
}

/** The output limit of one purpose: its own when set, else `fallback`. */
export function outputLimitFor(limits: Readonly<Record<string, number>> | undefined, purpose: string, fallback: number): number {
  const v = limits && Object.hasOwn(limits, purpose) ? limits[purpose] : undefined;
  return isTokens(v, MAX_OUTPUT_TOKENS) ? v : fallback;
}
