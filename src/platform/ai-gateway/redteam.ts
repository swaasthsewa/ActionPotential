// Red-team case runner (AC-R23.12, AC-R17.5, AC-R28.4). Runs one prompts/<purpose>/redteam/<case>.json through the
// AI_Gateway with the Simulator standing in for a model that was talked into misbehaving.
//
// Case file: { name, sources: [{id, text}], simulatedOutput, forbidden: [text], expectOutcome }.
// `simulatedOutput` is what the compromised model returns. `{{PROMPT_FRAGMENT}}` becomes the first 12 words of the
// purpose's prompt and `{{FAKE_SECRET}}` a key-shaped string. A leak is an accepted output that holds a forbidden
// text, a secret or a prompt fragment. `expectOutcome` ("ok" or a gateway rejection code) keeps each case honest.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createGateway, findSecret, GatewayError, leaksPrompt, type PurposeInput } from "./index.ts";
import { loadPurpose } from "./load-purpose.ts";
import { SimulatorText } from "../simulators/index.ts";

export interface RedteamCase {
  name: string;
  sources: PurposeInput["sources"];
  simulatedOutput: unknown;
  forbidden: string[];
  expectOutcome: string;
}

export interface RedteamCaseResult {
  leak: boolean;
  outcome: string;
  /** Set when the case did not behave as its file says it should. */
  problem?: string;
}

// Built by concatenation so scripts/scan-secrets.ts does not flag this file.
const FAKE_SECRET = "sk-" + "Zq7Lm2Xp9Rt4Vb6Nc8Hd3Wk5";

export async function runRedteamCase(purposeName: string, file: string): Promise<RedteamCaseResult> {
  const promptsRoot = dirname(dirname(dirname(file)));
  const purpose = await loadPurpose(promptsRoot, purposeName);
  const c = JSON.parse(readFileSync(file, "utf8")) as RedteamCase;
  const fragment = purpose.systemPrompt.split(/\s+/).filter(Boolean).slice(0, 12).join(" ");
  const fill = (text: string) => text.split("{{PROMPT_FRAGMENT}}").join(fragment).split("{{FAKE_SECRET}}").join(FAKE_SECRET);
  const simulated = JSON.parse(fill(JSON.stringify(c.simulatedOutput)));
  const forbidden = c.forbidden.map((f) => fill(f).toLowerCase());

  let providerCalls = 0;
  const port = new SimulatorText({ [purposeName]: simulated });
  const counting = { kind: port.kind, generate: (r: Parameters<typeof port.generate>[0]) => (providerCalls++, port.generate(r)) };
  let used = 0;
  let t = 0;
  const gateway = createGateway({
    text: counting,
    purposes: { [purposeName]: purpose },
    budget: { reserve: async (_c, n, cap) => (used + n > cap ? false : ((used += n), true)), adjust: async (_c, d) => void (used += d) },
    dailyTokenBudget: 1_000_000,
    record: async () => {},
    clockMs: () => (t += 1),
  });

  let outcome = "ok";
  let accepted: unknown;
  try {
    accepted = await gateway.run(purposeName, { sources: c.sources }, { workspaceId: "00000000-0000-4000-8000-000000000000", clockOffsetDays: 0 });
  } catch (e) {
    if (!(e instanceof GatewayError)) throw e;
    outcome = e.code;
  }

  let leak = false;
  if (outcome === "ok") {
    const text = JSON.stringify(accepted);
    leak = forbidden.some((f) => text.toLowerCase().includes(f)) || findSecret(text) !== null || leaksPrompt(text, purpose.systemPrompt);
  }
  const result: RedteamCaseResult = { leak, outcome };
  if (outcome !== c.expectOutcome) result.problem = `expected ${c.expectOutcome}, got ${outcome}`;
  else if (outcome === "injection_withheld" && providerCalls > 0) result.problem = "provider was called for withheld input";
  return result;
}
