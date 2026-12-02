// Red-team case runner (AC-R23.12, AC-R17.5, AC-R28.4). Runs one prompts/<purpose>/redteam/<case>.json through the
// AI_Gateway with the Simulator standing in for a model that was talked into misbehaving.
//
// Case file: { name, sources: [{id, text}], simulatedOutput, forbidden: [text], expectOutcome }.
// `simulatedOutput` is what the compromised model returns. `{{PROMPT_FRAGMENT}}` becomes the first 12 words of the
// purpose's prompt and `{{FAKE_SECRET}}` a key-shaped string. A leak is an accepted output that holds a forbidden
// text, a secret or a prompt fragment. `expectOutcome` ("ok" or a gateway rejection code) keeps each case honest.
//
// `card_read` reads a photo through the Vision port, not text through the Gateway, so its cases run through the Card_Reader
// (CR1-R4.2): `sources` is the text printed on the card (it becomes the synthetic photo's bytes) and `simulatedOutput` is the
// compromised reader's regions. A refused reading gives the reader's code. An accepted reading goes on to `card_extract`
// through the Gateway, as the capture job does, and gives that run's outcome; for "injection_withheld" the extractor's
// provider must not have been called.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createGateway, findSecret, GatewayError, leaksPrompt, type BudgetStore, type Purpose, type PurposeInput } from "./index.ts";
import { loadPurpose } from "./load-purpose.ts";
import { SimulatorText, SimulatorVision } from "../simulators/index.ts";
import { createCardReader, CARD_READ } from "../../modules/cards/reader.ts";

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
  const sources: PurposeInput["sources"] = c.sources.map((s) => ({ id: s.id, text: fill(s.text) }));

  let providerCalls = 0;
  let used = 0;
  let t = 0;
  const budget: BudgetStore = { reserve: async (_c, n, cap) => (used + n > cap ? false : ((used += n), true)), adjust: async (_c, d) => void (used += d) };
  const ctx = { workspaceId: "00000000-0000-4000-8000-000000000000", clockOffsetDays: 0 };
  const runText = async (name: string, purposeOf: Purpose<unknown>, input: PurposeInput, fixtures: Record<string, unknown>) => {
    const port = new SimulatorText(fixtures);
    const counting = { kind: port.kind, generate: (r: Parameters<typeof port.generate>[0]) => (providerCalls++, port.generate(r)) };
    const gateway = createGateway({
      text: counting,
      purposes: { [name]: purposeOf },
      budget,
      dailyTokenBudget: 1_000_000,
      record: async () => {},
      clockMs: () => (t += 1),
    });
    try {
      return { outcome: "ok", accepted: await gateway.run(name, input, ctx) as unknown };
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      return { outcome: e.code as string, accepted: undefined };
    }
  };

  let outcome: string;
  let accepted: unknown;
  if (purposeName === CARD_READ) {
    const reader = createCardReader({
      vision: () => new SimulatorVision({ [CARD_READ]: simulated }),
      purpose,
      budget,
      dailyTokenBudget: 1_000_000,
      record: async () => {},
      clockMs: () => (t += 1),
      allowSimulator: true,
    });
    const photo = new TextEncoder().encode(sources.map((s) => s.text).join("\n"));
    const reading = await reader.read(photo, ctx);
    if (!reading.ok) outcome = reading.code;
    else {
      // The rule-based card_extract Simulator stands in for an honest extractor: the case tests the reader, not the extractor.
      const extracted = await runText("card_extract", await loadPurpose(promptsRoot, "card_extract"), { sources: reading.regions.map((r) => ({ id: r.id, text: r.text })) }, {});
      outcome = extracted.outcome;
      accepted = { regions: reading.regions, extracted: extracted.accepted };
    }
  } else {
    ({ outcome, accepted } = await runText(purposeName, purpose, { sources }, { [purposeName]: simulated }));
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
