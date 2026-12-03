// This site's card batch estimate (CR-02 task W2-E6; CR2-R22.1; AC-R4.2a, AC-R4.2b): the read mode from SANDBOX_MODE and
// AI_MODE, the configured AI rates (AI_COST_PER_1K_INPUT_INR, AI_COST_PER_1K_OUTPUT_INR) and the token budgets of card_read
// and card_extract from prompts/<purpose>/budget.json. Server only (it reads the config and two small files); the rules are in
// ./batch.ts. The budgets are read once per process: they ship with the build.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aiCostRates, loadConfig } from "../../platform/config/index.ts";
import { CARD_EXTRACT, cardReadMode, cardTokens, estimateBasis, type CardTokens, type PurposeBudget } from "./batch.ts";
import type { EstimateBasis } from "./batch-words.ts";
import { CARD_READ } from "./reader.ts";

let tokens: CardTokens | null = null;

function readBudget(root: string, purpose: string): PurposeBudget | null {
  try {
    const v: unknown = JSON.parse(readFileSync(join(root, purpose, "budget.json"), "utf8"));
    return v && typeof v === "object" ? (v as PurposeBudget) : null;
  } catch {
    // A missing or broken file falls back to the reserve the reader itself uses (cardTokens).
    return null;
  }
}

/** One card's tokens on this site, from the prompts folder (`root`, default ./prompts under the working directory). */
export function siteCardTokens(root: string = join(process.cwd(), "prompts")): CardTokens {
  tokens ??= cardTokens(readBudget(root, CARD_READ), readBudget(root, CARD_EXTRACT));
  return tokens;
}

/** The estimate basis on this site for `day` (YYYY-MM-DD, the workspace's day). */
export function siteEstimateBasis(day: string): EstimateBasis {
  const config = loadConfig();
  const mode = cardReadMode({ sandboxMode: config.get("SANDBOX_MODE"), aiMode: config.get("AI_MODE") });
  return estimateBasis({ tokens: siteCardTokens(), rates: aiCostRates(config), mode, day });
}
