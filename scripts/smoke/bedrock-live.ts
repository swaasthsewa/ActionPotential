// Live smoke test for the Bedrock text and vision adapters (CR-02 W5-07, CR2-R38.1, decisions D8 and OD-E). Not part of
// `npm test`: it calls real Bedrock, so the owner runs it once on the host (or anywhere with the host role's permissions)
// after model access is granted, and before setting AI_MODE=live. It lives under scripts/ because the image ships scripts/ and
// leaves tests/ out (.dockerignore), so it must import nothing under tests/.
//
// What it does, with the same adapter (src/platform/ai-live/bedrock.ts) and the same checks the app uses:
// - Text: one chat_extract call over a 10-line synthetic Hinglish WhatsApp chat, parsed and windowed as an import is, through
//   the AI Gateway (schema check, quote check, secret and prompt scans). Prints the model, latency, tokens, checks and facts.
// - Vision: one synthetic card photo through the Card_Reader (card_read, Bedrock vision), then its regions through card_extract
//   as the capture job does. Prints the fields and the checks.
// Exits 0 only when both pass, 1 when either fails, 2 when not configured. It never prints credentials, headers or prompts.
//
// Run (Node 22, from the repo root, or in a container on the host):
//   AWS_REGION=ap-south-1 AP_CREDENTIALS_SOURCE=ec2 node --experimental-strip-types scripts/smoke/bedrock-live.ts
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ec2InstanceRoleCredentials, type CredentialSource } from "../../src/platform/storage/s3.ts";
import { createBedrockText, createBedrockVision, type BedrockOptions } from "../../src/platform/ai-live/bedrock.ts";
import { DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID, isModelId } from "../../src/platform/ai-live/models.ts";
import { readOutputLimits } from "../../src/platform/ai-live/output-limits.ts";
import { createGateway, GatewayError, type BudgetStore, type GatewayRecord } from "../../src/platform/ai-gateway/index.ts";
import { loadPurpose } from "../../src/platform/ai-gateway/load-purpose.ts";
import { parse } from "../../src/modules/import-whatsapp/index.ts";
import { chatWindows } from "../../src/modules/imports/index.ts";
import { createCardReader, CARD_READ } from "../../src/modules/cards/reader.ts";
import { extractCard, type CardField } from "../../src/modules/cards/index.ts";
import { MAX_IMAGE_BYTES } from "../../src/modules/capture/index.ts";
import { cardPhoto } from "../lib/card-photo.ts";
import { isMain } from "../lib/files.ts";
import { bedrockSmokeEnvFromEnv } from "../../src/platform/config/index.ts";

export const HELP = `Not run: set AWS_REGION and credentials.
  AWS_REGION            the Bedrock region, for example ap-south-1
  AP_CREDENTIALS_SOURCE=ec2  use the EC2 instance role (on the host); otherwise
  AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and AWS_SESSION_TOKEN  for a role with bedrock:InvokeModel
  AI_TEXT_MODEL_ID      optional, default ${DEFAULT_TEXT_MODEL_ID}
  AI_VISION_MODEL_ID    optional, default ${DEFAULT_VISION_MODEL_ID}
  AP_SMOKE_CARD         optional: a photo (PNG or JPEG, up to 10 MB) of a synthetic card you made; default the repo's sample card
On the host:
  AWS_REGION=ap-south-1 AP_CREDENTIALS_SOURCE=ec2 node --experimental-strip-types scripts/smoke/bedrock-live.ts`;

/** The user's own name in the sample chat; their lines read "You" in the window, as in an import. */
export const SAMPLE_ME = "Aman Gupta";

/** A synthetic one-to-one chat in the WhatsApp export format: no real people, reserved addresses and numbers only. */
export const SAMPLE_CHAT = `14/11/2026, 10:01 - Aman Gupta: Namaste Ritu ji, kal expo mein milke achha laga
14/11/2026, 10:03 - Ritu Malhotra: Haan Aman, humein smart class ke liye 12 projectors chahiye
14/11/2026, 10:04 - Ritu Malhotra: Budget around 4.5 lakh hai, usse zyada nahi ho payega
14/11/2026, 10:06 - Aman Gupta: Theek hai, main 12 units ka quote bhej deta hoon
14/11/2026, 10:07 - Aman Gupta: Installation free rahega agar order 20 December tak confirm ho
14/11/2026, 10:09 - Ritu Malhotra: Principal sir se baat karni padegi, woh Monday ko decide karenge
14/11/2026, 10:10 - Ritu Malhotra: Quote ritu@malhotra-school.example.com par email kar dijiye, ya +91 99999 07001 pe WhatsApp
14/11/2026, 10:12 - Aman Gupta: Bilkul, aaj shaam tak bhej dunga
14/11/2026, 10:13 - Ritu Malhotra: Warranty kitne saal ki hai? Pichli company ne sirf 1 saal di thi
14/11/2026, 10:15 - Aman Gupta: 3 saal ki warranty hai, on-site service ke saath
`;

/** The id the chat window goes to the Gateway under; its facts' quotes must be found in it. */
export const CHAT_SOURCE_ID = "chat-window-1";

export interface SmokeConfig {
  region: string;
  credentials: CredentialSource;
  /** Which credentials, in words, for the summary (never the credentials themselves). */
  credentialSource: "the EC2 instance role" | "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY";
  textModelId: string;
  visionModelId: string;
  /** AP_SMOKE_CARD, or null for the repo's sample card. */
  cardPath: string | null;
}

export type SmokeArgs = { ok: true; config: SmokeConfig } | { ok: false; code: 0 | 2; message: string };

const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;

/** Reads the arguments and the environment. No call is made here: the instance role is fetched at the first request. */
export function parseSmokeArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>>, ec2: () => CredentialSource = ec2InstanceRoleCredentials): SmokeArgs {
  if (argv.includes("--help") || argv.includes("-h")) return { ok: false, code: 0, message: HELP };
  if (argv.length > 0) return { ok: false, code: 2, message: HELP };
  const region = env.AWS_REGION ?? "";
  let credentials: CredentialSource | null = null;
  let credentialSource: SmokeConfig["credentialSource"] = "the EC2 instance role";
  if (env.AP_CREDENTIALS_SOURCE === "ec2") credentials = ec2();
  else if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    credentials = { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}) };
    credentialSource = "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY";
  }
  if (!region || !credentials) return { ok: false, code: 2, message: HELP };
  if (!REGION.test(region)) return { ok: false, code: 2, message: "AWS_REGION is not a region name, for example ap-south-1." };
  const textModelId = env.AI_TEXT_MODEL_ID || DEFAULT_TEXT_MODEL_ID;
  const visionModelId = env.AI_VISION_MODEL_ID || DEFAULT_VISION_MODEL_ID;
  for (const [name, id] of [["AI_TEXT_MODEL_ID", textModelId], ["AI_VISION_MODEL_ID", visionModelId]] as const) {
    if (!isModelId(id)) return { ok: false, code: 2, message: `${name} is not a Bedrock model id, inference profile id or ARN.` };
  }
  return { ok: true, config: { region, credentials, credentialSource, textModelId, visionModelId, cardPath: env.AP_SMOKE_CARD || null } };
}

export interface SmokeDeps {
  print(line: string): void;
  /** Overrides for tests: a fake Bedrock, a fixed clock, a card file. */
  fetch?: BedrockOptions["fetch"];
  now?: () => Date;
  clockMs?: () => number;
  readFile?: (path: string) => Uint8Array;
  promptsRoot?: string;
}

const PROMPTS = fileURLToPath(new URL("../../prompts", import.meta.url));

/** Runs both calls and prints the summary. Answers the exit code: 0 when both passed, 1 otherwise. */
export async function runSmoke(c: SmokeConfig, d: SmokeDeps): Promise<number> {
  const promptsRoot = d.promptsRoot ?? PROMPTS;
  const clockMs = d.clockMs ?? (() => performance.now());
  const base = { region: c.region, credentials: c.credentials, outputLimits: readOutputLimits(promptsRoot), ...(d.fetch ? { fetch: d.fetch } : {}), ...(d.now ? { now: d.now } : {}) };
  // A workspace id of its own and an in-memory budget: nothing of a real workspace is read or counted.
  const ctx = { workspaceId: randomUUID(), clockOffsetDays: 0 };
  const budget: BudgetStore = { reserve: async () => true, adjust: async () => undefined };
  const records: GatewayRecord[] = [];
  const record = async (r: GatewayRecord) => void records.push(r);
  const last = (purpose: string) => [...records].reverse().find((r) => r.purpose === purpose);
  const usage = (purpose: string) => {
    const r = last(purpose);
    if (!r) return;
    d.print(`  Latency: ${Math.round(r.latencyMs)} ms`);
    if (r.inputTokens !== undefined && r.outputTokens !== undefined) d.print(`  Tokens: ${r.inputTokens} in, ${r.outputTokens} out`);
  };
  const gateway = createGateway({
    text: createBedrockText({ ...base, modelId: c.textModelId }),
    purposes: { chat_extract: await loadPurpose(promptsRoot, "chat_extract"), card_extract: await loadPurpose(promptsRoot, "card_extract") },
    budget,
    dailyTokenBudget: 1_000_000,
    record,
    clockMs,
  });
  d.print(`Region ${c.region}, credentials from ${c.credentialSource}.`);

  // ---------- text: chat_extract ----------
  d.print("Text (chat_extract)");
  d.print(`  Model: ${c.textModelId}`);
  const windows = chatWindows(parse(SAMPLE_CHAT), SAMPLE_ME);
  const source = { id: CHAT_SOURCE_ID, text: windows[0]?.text ?? "" };
  d.print(`  Sent: a synthetic Hinglish chat of ${SAMPLE_CHAT.trim().split("\n").length} lines`);
  let textOk = false;
  try {
    const out = await gateway.run<{ facts: { kind: string; value: string; quote: string }[] }>("chat_extract", { sources: [source] }, ctx);
    usage("chat_extract");
    d.print("  Schema check: passed");
    d.print(`  Quote check: passed (${out.facts.length} ${out.facts.length === 1 ? "fact" : "facts"}, every quote found word for word in the chat)`);
    d.print("  Secret and prompt scans: passed");
    d.print("  Facts:");
    for (const f of out.facts) d.print(`    - ${f.kind}: ${f.value} ("${f.quote}")`);
    if (out.facts.length === 0) d.print("    (none: the model found no facts, which this chat should give)");
    textOk = out.facts.length > 0;
  } catch (e) {
    usage("chat_extract");
    printRefusal(d, e);
  }

  // ---------- vision: card_read, then card_extract ----------
  d.print("Vision (card_read, then card_extract)");
  d.print(`  Model: ${c.visionModelId}`);
  let image: Uint8Array;
  if (c.cardPath) {
    try {
      image = (d.readFile ?? ((p) => new Uint8Array(readFileSync(p))))(c.cardPath);
    } catch {
      d.print("  AP_SMOKE_CARD could not be read. Give the path of a PNG or JPEG photo.");
      return finish(d, textOk, false);
    }
    if (image.length > MAX_IMAGE_BYTES) {
      d.print("  AP_SMOKE_CARD must be a PNG or JPEG photo of at most 10 MB.");
      return finish(d, textOk, false);
    }
    d.print(`  Card: AP_SMOKE_CARD (${image.length} bytes)`);
  } else {
    image = new Uint8Array(cardPhoto(0).buffer);
    d.print(`  Card: the repo's sample card photo (src/platform/simulators/card-photo.ts, ${image.length} bytes)`);
  }
  // The reader turns a provider error into "did not answer"; the port's own error (a status, never a body) is kept for the summary.
  const vision = createBedrockVision({ ...base, modelId: c.visionModelId });
  let visionError: string | null = null;
  const reader = createCardReader({
    vision: () => ({ ...vision, read: (req) => vision.read(req).catch((e: unknown) => ((visionError = e instanceof Error ? e.message : "provider error"), Promise.reject(e))) }),
    purpose: await loadPurpose(promptsRoot, CARD_READ),
    budget,
    dailyTokenBudget: 1_000_000,
    record,
    clockMs,
    allowSimulator: false,
  });
  const reading = await reader.read(image, ctx);
  usage(CARD_READ);
  let visionOk = false;
  if (!reading.ok) {
    d.print(`  Refused (${reading.code}): ${visionError ?? last(CARD_READ)?.reason ?? reading.message}`);
    d.print(`  Schema check: ${reading.code === "provider" || reading.code === "not_set_up" || reading.code === "budget" ? "not run" : reading.code === "schema" ? "failed" : "passed"}`);
  } else {
    d.print(`  Regions read: ${reading.regions.length}`);
    d.print("  Schema check: passed");
    d.print("  Secret and prompt scans: passed");
    if (reading.unreadable) {
      // As the capture job does, an unreadable card goes to review and card_extract is not called.
      if (c.cardPath) d.print("  The model read no text on your card. Use a sharp photo of a card with printed words.");
      else d.print("  The model found no printed text: the repo's sample card has grey bars, not words. Set AP_SMOKE_CARD to read fields.");
      visionOk = !c.cardPath;
    } else {
      d.print(`  Then card_extract on the regions, through the AI Gateway (text model ${c.textModelId})`);
      const out = await extractCard(gateway, { cardId: "smoke-card", regions: reading.regions }, ctx);
      usage("card_extract");
      if (out.status === "extracted") {
        d.print("  Schema check: passed");
        d.print("  Region check: passed (every field is printed in the region it names)");
        d.print("  Fields:");
        const card = out.card;
        const show = (name: string, f: CardField | null | undefined) => f && d.print(`    - ${name}: ${f.value} (confidence ${f.confidence})`);
        show("name", card.name);
        show("title", card.title);
        show("organisation", card.organisation);
        for (const f of card.phones) show("phone", f);
        for (const f of card.emails) show("email", f);
        show("website", card.website);
        show("address", card.address);
        visionOk = true;
      } else if (out.status === "failed") {
        const code = out.code;
        d.print(`  Schema check: ${code === "schema" ? "failed" : code === "provider" || code === "budget" || code === "injection_withheld" ? "not run" : "passed"}`);
        if (code === "guard") d.print("  Region check: failed (a field is not printed in the region it names)");
        else d.print(`  Refused (${code}): ${last("card_extract")?.reason ?? "no reason recorded"}`);
      } else {
        d.print(`  card_extract answered ${out.status === "unreadable" ? "unreadable" : "not a business card"}; no fields.`);
        visionOk = !c.cardPath;
      }
    }
  }
  return finish(d, textOk, visionOk);
}

function printRefusal(d: SmokeDeps, e: unknown): void {
  if (!(e instanceof GatewayError)) {
    d.print(`  Failed: ${e instanceof Error ? e.name : "unknown error"}`);
    return;
  }
  // GatewayError messages name the check and the source, never the reply, the prompt or a header.
  const schema = e.code === "schema" ? "failed" : e.code === "provider" || e.code === "budget" || e.code === "injection_withheld" ? "not run" : "passed";
  d.print(`  Schema check: ${schema}`);
  if (e.code === "evidence") d.print("  Quote check: failed (a quote is not word for word in the chat)");
  d.print(`  Refused: ${e.message}`);
}

function finish(d: SmokeDeps, textOk: boolean, visionOk: boolean): number {
  if (textOk && visionOk) {
    d.print("Result: both calls passed.");
    return 0;
  }
  d.print(`Result: failed (text ${textOk ? "passed" : "failed"}, vision ${visionOk ? "passed" : "failed"}).`);
  return 1;
}

export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Promise<number> {
  const args = parseSmokeArgs(argv, env);
  if (!args.ok) {
    console.log(args.message);
    return args.code;
  }
  return runSmoke(args.config, { print: (l) => console.log(l) });
}

if (isMain(import.meta.url)) process.exit(await main(process.argv.slice(2), bedrockSmokeEnvFromEnv()));
