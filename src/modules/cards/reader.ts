// Card_Reader (task 21.1, AC-R4.3, AC-R28.1a, AC-R28.6a): turns one card photo into text regions through the Vision port,
// purpose `card_read`. It applies the same controls as the AI_Gateway does for text: the daily token budget, the versioned
// prompt, the output schema, and a cost and latency record. The regions then go to `card_extract` through the Gateway, which
// runs the Injection_Check on their text, so text printed on a card never reaches a prompt unchecked.
// Live: Bedrock vision (AI_MODE=live with AWS credentials). Sandbox: the Vision Simulator, labelled *Simulated*.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import type { AiVisionPort } from "../../platform/ports/index.ts";
import type { BudgetStore, GatewayRecord, Purpose } from "../../platform/ai-gateway/index.ts";
import type { CardRegion } from "./index.ts";

export const CARD_READ = "card_read";
/** What one card photo is reserved against the daily budget before the call; corrected to the reported tokens after it. */
export const CARD_READ_RESERVE = 2500;

export type CardReading = { ok: true; regions: CardRegion[]; simulated: boolean; unreadable: boolean } | { ok: false; code: "not_set_up" | "budget" | "provider" | "schema"; message: string };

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
}

export interface CardReader {
  read(image: Uint8Array, ctx: WorkspaceContext): Promise<CardReading>;
}

const MESSAGES = {
  not_set_up: "Card reading is not set up on this site yet.",
  budget: "Today's AI budget for this workspace is used up. The card will be read again later.",
  provider: "The card reader did not answer. The card will be read again later.",
  schema: "The card reader's answer was not usable.",
} as const;

export function createCardReader(d: CardReaderDeps): CardReader {
  return {
    async read(image, ctx) {
      const port = d.vision();
      const started = d.clockMs();
      const fail = async (code: keyof typeof MESSAGES, tokens = 0): Promise<CardReading> => {
        await d.record({ workspaceId: ctx.workspaceId, purpose: CARD_READ, outcome: code === "not_set_up" ? "provider" : code, reason: MESSAGES[code], tokens, costMicros: 0, latencyMs: d.clockMs() - started });
        return { ok: false, code, message: MESSAGES[code] };
      };
      if (!port || (port.kind === "simulator" && !d.allowSimulator)) return fail("not_set_up");
      const reserve = d.purpose.maxInputTokens ?? CARD_READ_RESERVE;
      if (!(await d.budget.reserve(ctx, reserve, d.dailyTokenBudget))) return fail("budget");
      let output: unknown;
      let tokens = reserve;
      try {
        const res = await port.read({ purpose: CARD_READ, system: d.purpose.systemPrompt, image });
        output = res.output;
        tokens = res.tokens;
      } catch {
        await d.budget.adjust(ctx, -reserve);
        return fail("provider");
      }
      await d.budget.adjust(ctx, tokens - reserve);
      const parsed = d.purpose.schema.safeParse(output);
      if (!parsed.success) return fail("schema", tokens);
      const regions = parsed.data.regions.filter((r) => r.text.trim() !== "").map((r) => ({ id: r.id, text: r.text.trim(), box: { ...r.box } }));
      await d.record({ workspaceId: ctx.workspaceId, purpose: CARD_READ, outcome: "ok", tokens, costMicros: 0, latencyMs: d.clockMs() - started });
      return { ok: true, regions, simulated: port.kind === "simulator", unreadable: parsed.data.unreadable === true || regions.length === 0 };
    },
  };
}
