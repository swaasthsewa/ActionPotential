// Gateway assembly for the Worker: every prompts/<name> purpose, the Postgres daily token budget, and the text port that compose selects.
// The text port is late-bound (a getter) because compose runs after the job deps that need the Gateway. UNVERIFIED: written without a database or Bedrock.
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createGateway, type AiCostRates, type Gateway, type GatewayRecord, type Purpose } from "./platform/ai-gateway/index.ts";
import { createSqlBudgetStore } from "./platform/ai-gateway/budget-store.ts";
import { loadPurpose } from "./platform/ai-gateway/load-purpose.ts";
import type { TxClient } from "./platform/tenancy/index.ts";
import type { AiTextPort } from "./platform/ports/index.ts";

/** Loads every prompts/<name>/ folder that has the three files loadPurpose needs. */
export async function loadAllPurposes(promptsRoot: string): Promise<Record<string, Purpose<any>>> {
  // any: Purposes have different output types, so the map holds Purpose of any output.
  const out: Record<string, Purpose<any>> = {};
  for (const e of readdirSync(promptsRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = join(promptsRoot, e.name);
    if (!["prompt.md", "schema.ts", "budget.json"].every((f) => existsSync(join(dir, f)))) continue;
    out[e.name] = await loadPurpose(promptsRoot, e.name);
  }
  return out;
}

export interface LiveGatewayInput {
  client: TxClient;
  promptsRoot: string;
  /** Purposes given directly (the Web process imports its few statically); otherwise every folder under promptsRoot is loaded. */
  purposes?: Record<string, Purpose<any>>;
  dailyTokenBudget: number;
  /** Late-bound: the text port compose selects. Throws while unset, which fails the job and lets it retry. */
  text: () => AiTextPort | undefined;
  record: (r: GatewayRecord) => void;
  /** False in production outside SANDBOX_MODE: a Simulator reply must never become stored facts for real people. */
  allowSimulator: boolean;
  clockMs?: () => number;
  /** AI_COST_PER_1K_INPUT_INR and AI_COST_PER_1K_OUTPUT_INR (CR-A01); without them every cost reads 0. */
  costRates?: AiCostRates;
  /** CR2-P9 (W3-L1): the Worker passes jobTransactionOpen, so an AI call inside a job transaction is refused. */
  transactionOpen?: () => boolean;
}

export async function buildLiveGateway(i: LiveGatewayInput): Promise<Gateway> {
  const purposes = i.purposes ?? (await loadAllPurposes(i.promptsRoot));
  if (Object.keys(purposes).length === 0) throw new Error(`no AI purposes found under ${i.promptsRoot}`);
  const text: AiTextPort = {
    get kind() {
      return i.text()?.kind ?? "simulator";
    },
    // Late-bound like kind: the model of the port that answers.
    get model() {
      return i.text()?.model;
    },
    generate: (req) => {
      const port = i.text();
      if (!port) throw new Error("text port is not ready");
      if (port.kind === "simulator" && !i.allowSimulator) throw new Error("AI_MODE is simulator in production; set AI_MODE=live (and SANDBOX_MODE=false) to process real imports");
      return port.generate(req);
    },
  };
  return createGateway({
    text,
    purposes,
    budget: createSqlBudgetStore(i.client),
    dailyTokenBudget: i.dailyTokenBudget,
    record: async (r) => i.record(r),
    clockMs: i.clockMs ?? (() => performance.now()),
    ...(i.costRates ? { costRates: i.costRates } : {}),
    ...(i.transactionOpen ? { transactionOpen: i.transactionOpen } : {}),
  });
}
