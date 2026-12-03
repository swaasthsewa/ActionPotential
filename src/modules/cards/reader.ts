// Card_Reader (task 21.1, AC-R4.3, AC-R28.1a, AC-R28.6a): turns one card photo into text regions through the Vision port,
// purpose `card_read`. It applies the same controls as the AI_Gateway does for text: the daily token budget, the versioned
// prompt, the output schema, the secret and system-prompt scans (CR1-R4.1, AC-R31.4), and a cost and latency record. The
// regions then go to `card_extract` through the Gateway, which runs the Injection_Check on their text, so text printed on a
// card never reaches a prompt unchecked.
// Live: Bedrock vision (AI_MODE=live with AWS credentials). Sandbox: the Vision Simulator, labelled *Simulated*.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { AiVisionPort } from "../../platform/ports/index.ts";
import { aiCostInr, findSecret, leaksPrompt, splitTokens, SIMULATOR_MODEL, UNKNOWN_MODEL, type AiCostRates, type BudgetStore, type GatewayRecord, type Purpose } from "../../platform/ai-gateway/index.ts";
import type { CardRegion } from "./index.ts";

export const CARD_READ = "card_read";
/** What one card photo is reserved against the daily budget before the call; corrected to the reported tokens after it. */
export const CARD_READ_RESERVE = 2500;

export type CardReadRefusal = "not_set_up" | "budget" | "provider" | "schema" | "secret_leak" | "prompt_leak";
export type CardReading = { ok: true; regions: CardRegion[]; simulated: boolean; unreadable: boolean } | { ok: false; code: CardReadRefusal; message: string };

export interface CardReaderDeps {
  /** Late-bound: compose picks the port after the job deps are built. */
  vision: () => AiVisionPort | undefined;
  purpose: Purpose<{ regions: CardRegion[]; unreadable?: boolean }>;
  budget: BudgetStore;
  dailyTokenBudget: number;
  record(r: GatewayRecord): Promise<void>;
  clockMs(): number;
  /** False in production outside Sandbox_Mode: a Simulated card must never become a real person's details. */
  allowSimulator: boolean;
  /** Rupees per 1,000 input and output tokens, from config, for the record's cost estimate (CR-A01). */
  costRates?: AiCostRates;
}

export interface CardReader {
  read(image: Uint8Array, ctx: WorkspaceContext): Promise<CardReading>;
}

const MESSAGES = {
  not_set_up: "Card reading is not set up on this site yet.",
  budget: "Today's AI budget for this workspace is used up. The card will be read again later.",
  provider: "The card reader did not answer. The card will be read again later.",
  schema: "The card reader's answer was not usable.",
  secret_leak: "The card was refused because its text looks like a secret key or password. Nothing from it was kept.",
  prompt_leak: "The card was refused because its text repeats the card reader's own instructions. Nothing from it was kept.",
} as const satisfies Record<CardReadRefusal, string>;

/**
 * The Gateway's output scans (AC-R31.4) over a card's regions: each region's id and text for a key-shaped string, each text
 * and all texts read in order for a run of the system prompt (a fragment split over two regions is still found). Returns the
 * refusal and a reason for the record that names the region and the pattern, never the matched text.
 */
export function scanRegions(regions: CardRegion[], systemPrompt: string): { code: "secret_leak" | "prompt_leak"; reason: string } | null {
  for (const r of regions) {
    const secret = findSecret(r.id) ?? findSecret(r.text);
    if (secret) return { code: "secret_leak", reason: `region ${r.id} matches ${secret}` };
  }
  for (const r of regions) {
    if (leaksPrompt(r.text, systemPrompt)) return { code: "prompt_leak", reason: `region ${r.id} repeats system prompt text` };
  }
  if (leaksPrompt(regions.map((r) => r.text).join(" "), systemPrompt)) return { code: "prompt_leak", reason: "regions together repeat system prompt text" };
  return null;
}

export function createCardReader(d: CardReaderDeps): CardReader {
  return {
    async read(image, ctx) {
      const port = d.vision();
      const started = d.clockMs();
      // Set once the port answered: the model and the token split, for the record and the AI usage per purpose (CR-A01).
      let usage: Pick<GatewayRecord, "model" | "inputTokens" | "outputTokens" | "costInr"> = {};
      const fail = async (code: CardReadRefusal, tokens = 0, reason: string = MESSAGES[code]): Promise<CardReading> => {
        await d.record({ workspaceId: ctx.workspaceId, purpose: CARD_READ, outcome: code === "not_set_up" ? "provider" : code, reason, tokens, costMicros: 0, latencyMs: d.clockMs() - started, ...usage });
        return { ok: false, code, message: MESSAGES[code] };
      };
      if (!port || (port.kind === "simulator" && !d.allowSimulator)) return fail("not_set_up");
      const reserve = d.purpose.maxInputTokens ?? CARD_READ_RESERVE;
      // A refusal is a BudgetRefusal object (truthy), so only an exact true reserves (CR2-R16.3).
      if ((await d.budget.reserve(ctx, reserve, d.dailyTokenBudget)) !== true) return fail("budget");
      let output: unknown;
      let tokens = reserve;
      let split: { inputTokens: number; outputTokens: number };
      try {
        const res = await port.read({ purpose: CARD_READ, system: d.purpose.systemPrompt, image });
        output = res.output;
        tokens = res.tokens;
        // Without the provider's split, the whole count is the photo and the prompt (input).
        split = splitTokens(res, res.tokens);
      } catch {
        await d.budget.adjust(ctx, -reserve);
        return fail("provider");
      }
      await d.budget.adjust(ctx, tokens - reserve);
      const model = port.model ?? (port.kind === "simulator" ? SIMULATOR_MODEL : UNKNOWN_MODEL);
      usage = { model, ...split, costInr: aiCostInr(model, split.inputTokens, split.outputTokens, d.costRates) };
      await d.budget.recordCall?.(ctx, { purpose: CARD_READ, model, ...split });
      const parsed = d.purpose.schema.safeParse(output);
      if (!parsed.success) return fail("schema", tokens);
      const regions = parsed.data.regions.filter((r) => r.text.trim() !== "").map((r) => ({ id: r.id, text: r.text.trim(), box: { ...r.box } }));
      // Scanned before the regions leave the reader: a refused card returns no regions, so nothing from it is stored.
      const refused = scanRegions(regions, d.purpose.systemPrompt);
      if (refused) return fail(refused.code, tokens, refused.reason);
      await d.record({ workspaceId: ctx.workspaceId, purpose: CARD_READ, outcome: "ok", tokens, costMicros: 0, latencyMs: d.clockMs() - started, ...usage });
      return { ok: true, regions, simulated: port.kind === "simulator", unreadable: parsed.data.unreadable === true || regions.length === 0 };
    },
  };
}
