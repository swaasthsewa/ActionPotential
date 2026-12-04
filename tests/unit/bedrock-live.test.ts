// CR-02 W5-07 (CR2-R38.1 model configuration; decision D8 and OD-E live AI): the Bedrock live smoke test,
// scripts/smoke/bedrock-live.ts, against an injected fetch that answers as Bedrock would. Checked here: the environment it reads
// (credentials, region, model ids; help and exit 2 without them), the summary it prints for the text call (chat_extract through
// the live adapter and the AI Gateway) and the vision call (card_read then card_extract), the exit code, and that nothing it
// prints holds a credential, a header or the prompt. Also: it imports nothing under tests/, and the image ships scripts/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { leaksPrompt } from "../../src/platform/ai-gateway/index.ts";
import { DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID } from "../../src/platform/ai-live/models.ts";
import { BEDROCK_SMOKE_VARS, bedrockSmokeEnvFromEnv } from "../../src/platform/config/index.ts";
import { HELP, SAMPLE_CHAT, parseSmokeArgs, runSmoke, type SmokeConfig } from "../../scripts/smoke/bedrock-live.ts";

// Assembled so the secret scanner does not read the fake keys as real ones.
const KEY_ID = ["AK", "IA", "EXAMPLE", "BEDROCK1"].join("");
const SECRET = ["wJalr", "XUtnFEMI", "K7MDENG", "bPxRfiCYBEDROCKKEY"].join("/");
const SESSION = ["session", "example", "bedrock"].join("-");
const KEYS = { AWS_REGION: "ap-south-1", AWS_ACCESS_KEY_ID: KEY_ID, AWS_SECRET_ACCESS_KEY: SECRET, AWS_SESSION_TOKEN: SESSION };
const NOW = new Date("2026-12-04T09:30:00Z");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// ---------- the environment ----------

test("without a region or credentials it prints the help and exits 2 (not run)", () => {
  for (const env of [{}, { AWS_REGION: "ap-south-1" }, { AWS_ACCESS_KEY_ID: KEY_ID, AWS_SECRET_ACCESS_KEY: SECRET }, { AWS_REGION: "ap-south-1", AWS_ACCESS_KEY_ID: KEY_ID }]) {
    const r = parseSmokeArgs([], env);
    assert.equal(r.ok, false, JSON.stringify(Object.keys(env)));
    if (r.ok) continue;
    assert.equal(r.code, 2);
    assert.equal(r.message, HELP);
  }
  assert.match(HELP, /AWS_REGION=ap-south-1 AP_CREDENTIALS_SOURCE=ec2 node --experimental-strip-types scripts\/smoke\/bedrock-live\.ts/);
  for (const name of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AI_TEXT_MODEL_ID", "AI_VISION_MODEL_ID", "AP_SMOKE_CARD"]) assert.ok(HELP.includes(name), name);
  // --help prints the same words and is not a failure; an unknown argument is.
  assert.deepEqual(parseSmokeArgs(["--help"], KEYS), { ok: false, code: 0, message: HELP });
  const odd = parseSmokeArgs(["--bucket=x"], KEYS);
  assert.equal(odd.ok, false);
  if (!odd.ok) assert.equal(odd.code, 2);
});

test("AP_CREDENTIALS_SOURCE=ec2 uses the instance role; otherwise the three key variables; models default to models.ts", async () => {
  let made = 0;
  const role = async () => ({ accessKeyId: KEY_ID, secretAccessKey: SECRET });
  const ec2 = parseSmokeArgs([], { AWS_REGION: "ap-south-1", AP_CREDENTIALS_SOURCE: "ec2", AWS_ACCESS_KEY_ID: "ignored" }, () => (made++, role));
  assert.ok(ec2.ok);
  if (!ec2.ok) return;
  assert.equal(made, 1);
  assert.equal(ec2.config.credentials, role, "the instance role, not the keys in the environment");
  assert.equal(ec2.config.credentialSource, "the EC2 instance role");
  assert.deepEqual([ec2.config.region, ec2.config.textModelId, ec2.config.visionModelId, ec2.config.cardPath], ["ap-south-1", DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID, null]);

  const keys = parseSmokeArgs([], KEYS, () => assert.fail("the instance role is not asked for"));
  assert.ok(keys.ok);
  if (!keys.ok) return;
  assert.deepEqual(keys.config.credentials, { accessKeyId: KEY_ID, secretAccessKey: SECRET, sessionToken: SESSION });
  assert.equal(keys.config.credentialSource, "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY");
  const noToken = parseSmokeArgs([], { ...KEYS, AWS_SESSION_TOKEN: "" });
  assert.ok(noToken.ok && !("sessionToken" in (noToken.config.credentials as object)));

  const models = parseSmokeArgs([], { ...KEYS, AI_TEXT_MODEL_ID: "anthropic.claude-test-v1:0", AI_VISION_MODEL_ID: "apac.anthropic.claude-vision-v2:0", AP_SMOKE_CARD: "./card.jpg" });
  assert.ok(models.ok);
  if (models.ok) assert.deepEqual([models.config.textModelId, models.config.visionModelId, models.config.cardPath], ["anthropic.claude-test-v1:0", "apac.anthropic.claude-vision-v2:0", "./card.jpg"]);
});

test("the environment is read through src/platform/config, and only the smoke test's own variables", () => {
  const saved = { ...process.env };
  try {
    process.env.AWS_REGION = "ap-south-1";
    process.env.AP_SMOKE_CARD = "./card.png";
    process.env.DATABASE_URL = "postgres://u:p@db.test:5432/d";
    delete process.env.AWS_SESSION_TOKEN;
    const env = bedrockSmokeEnvFromEnv();
    assert.equal(env.AWS_REGION, "ap-south-1");
    assert.equal(env.AP_SMOKE_CARD, "./card.png");
    assert.ok(!("DATABASE_URL" in env) && !("AWS_SESSION_TOKEN" in env));
    assert.deepEqual(Object.keys(env).filter((k) => !(BEDROCK_SMOKE_VARS as readonly string[]).includes(k)), []);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test("a model id or region that is not one is refused with exit 2 before any call", () => {
  for (const env of [{ ...KEYS, AI_TEXT_MODEL_ID: "../../etc" }, { ...KEYS, AI_VISION_MODEL_ID: "not a model" }, { ...KEYS, AWS_REGION: "ap-south-1.evil.test/" }]) {
    const r = parseSmokeArgs([], env);
    assert.equal(r.ok, false);
    if (r.ok) continue;
    assert.equal(r.code, 2);
    assert.ok(!r.message.includes(SECRET) && !r.message.includes(KEY_ID));
  }
});

test("the sample chat is 10 synthetic Hinglish lines with reserved addresses and numbers only", () => {
  const lines = SAMPLE_CHAT.trim().split("\n");
  assert.equal(lines.length, 10);
  for (const m of SAMPLE_CHAT.matchAll(/[\w.+-]+@[\w.-]+/g)) assert.match(m[0], /\.example\.com$/);
  for (const m of SAMPLE_CHAT.matchAll(/\+91[\d ]{10,}/g)) assert.match(m[0], /^\+91 99999 0\d{4}/);
});

// ---------- a fake Bedrock ----------

interface Call {
  url: string;
  purpose: string;
  maxTokens: number;
  image: boolean;
  signed: boolean;
}

/** Answers each Converse call by the purpose named in its system prompt's front matter. */
function fakeBedrock(answers: Partial<Record<"chat_extract" | "card_read" | "card_extract", unknown>>, status = 200) {
  const calls: Call[] = [];
  let t = 0;
  const fetch = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}") as { system: { text: string }[]; messages: { content: Record<string, unknown>[] }[]; inferenceConfig: { maxTokens: number } };
    const purpose = /purpose: (\w+)/.exec(body.system[0]!.text)?.[1] ?? "?";
    calls.push({ url, purpose, maxTokens: body.inferenceConfig.maxTokens, image: "image" in body.messages[0]!.content[0]!, signed: /^AWS4-HMAC-SHA256 Credential=/.test(init?.headers?.authorization ?? "") });
    t += 1;
    if (status !== 200) return new Response(JSON.stringify({ message: "denied" }), { status });
    const answer = answers[purpose as keyof typeof answers] ?? {};
    return new Response(JSON.stringify({ output: { message: { content: [{ text: JSON.stringify(answer) }] } }, usage: { inputTokens: 900 + t, outputTokens: 100 + t, totalTokens: 1000 + 2 * t } }), { status: 200 });
  };
  return { fetch, calls };
}

const WINDOW_QUOTE = "humein smart class ke liye 12 projectors chahiye";
const CHAT_FACTS = {
  facts: [
    { kind: "need", value: "12 projectors for smart classes", quote: WINDOW_QUOTE, sourceId: "chat-window-1", confidence: "high" },
    { kind: "price", value: "budget about 4.5 lakh", quote: "Budget around 4.5 lakh hai", sourceId: "chat-window-1", confidence: "medium" },
  ],
};
const REGIONS = {
  regions: [
    { id: "r1", text: "Kavya Reddy", box: { x: 0.08, y: 0.12, width: 0.6, height: 0.1 } },
    { id: "r2", text: "Head of Purchase", box: { x: 0.08, y: 0.25, width: 0.5, height: 0.08 } },
    { id: "r3", text: "kavya@reddy-school.example.com", box: { x: 0.08, y: 0.7, width: 0.7, height: 0.08 } },
  ],
};
const FIELDS = {
  fields: [
    { name: "name", value: "Kavya Reddy", confidence: 0.98, region: "r1" },
    { name: "title", value: "Head of Purchase", confidence: 0.9, region: "r2" },
    { name: "email", value: "kavya@reddy-school.example.com", confidence: 0.97, region: "r3" },
  ],
};
const GOOD = { chat_extract: CHAT_FACTS, card_read: REGIONS, card_extract: FIELDS };

function config(over: Partial<SmokeConfig> = {}): SmokeConfig {
  const r = parseSmokeArgs([], KEYS);
  assert.ok(r.ok);
  return { ...(r as { config: SmokeConfig }).config, ...over };
}

async function smoke(answers: Parameters<typeof fakeBedrock>[0], over: Partial<SmokeConfig> = {}, status = 200, readFile?: (p: string) => Uint8Array) {
  const bedrock = fakeBedrock(answers, status);
  const out: string[] = [];
  let ms = 0;
  const code = await runSmoke(config(over), { fetch: bedrock.fetch, now: () => NOW, clockMs: () => (ms += 250), print: (l) => void out.push(l), ...(readFile ? { readFile } : {}) });
  return { code, out: out.join("\n"), calls: bedrock.calls };
}

const PROMPTS = ["chat_extract", "card_read", "card_extract"].map((p) => readFileSync(join(ROOT, "prompts", p, "prompt.md"), "utf8"));

function assertNothingSecret(out: string) {
  for (const s of [KEY_ID, SECRET, SESSION, "AWS4-HMAC-SHA256", "authorization", "x-amz-", "Signature="]) assert.ok(!out.includes(s), `printed ${s}`);
  for (const p of PROMPTS) assert.equal(leaksPrompt(out, p), false, "printed a run of a prompt");
  assert.ok(!out.includes("<untrusted_data>"), "printed the wrapped data block");
}

// ---------- the summary ----------

test("both calls pass: it prints the model, latency, tokens, the checks, the facts and the fields, and exits 0", async () => {
  const r = await smoke(GOOD);
  assert.equal(r.code, 0, r.out);
  // Three Converse calls: chat_extract (text), card_read (vision), card_extract (text), each signed, each with its own limit.
  assert.deepEqual(r.calls.map((c) => [c.purpose, c.image, c.signed]), [["chat_extract", false, true], ["card_read", true, true], ["card_extract", false, true]]);
  assert.deepEqual(r.calls.map((c) => c.maxTokens), [2000, 1000, 600], "maxTokens is each purpose's maxOutputTokens from budget.json");
  assert.ok(r.calls.every((c) => c.url.startsWith("https://bedrock-runtime.ap-south-1.amazonaws.com/model/")));
  assert.ok(r.calls[0]!.url.includes(encodeURIComponent(DEFAULT_TEXT_MODEL_ID)) && r.calls[1]!.url.includes(encodeURIComponent(DEFAULT_VISION_MODEL_ID)));
  assert.match(r.out, /Text \(chat_extract\)/);
  assert.match(r.out, new RegExp(`Model: ${DEFAULT_TEXT_MODEL_ID.replace(/[.:]/g, "\\$&")}`));
  assert.match(r.out, /Latency: \d+ ms/);
  assert.match(r.out, /Tokens: 901 in, 101 out/);
  assert.match(r.out, /Schema check: passed/);
  assert.match(r.out, /Quote check: passed \(2 facts, every quote found word for word in the chat\)/);
  assert.ok(r.out.includes(`need: 12 projectors for smart classes ("${WINDOW_QUOTE}")`), r.out);
  assert.match(r.out, /Vision \(card_read, then card_extract\)/);
  assert.match(r.out, /Regions read: 3/);
  assert.match(r.out, /Tokens: 902 in, 102 out/);
  assert.match(r.out, /Secret and prompt scans: passed/);
  assert.match(r.out, /Region check: passed/);
  assert.match(r.out, /name: Kavya Reddy/);
  assert.match(r.out, /email: kavya@reddy-school\.example\.com/);
  assert.match(r.out, /Result: both calls passed/);
  assertNothingSecret(r.out);
});

test("a model id from the environment is the one called and printed", async () => {
  const r = await smoke(GOOD, { textModelId: "anthropic.claude-test-v1:0", visionModelId: "apac.anthropic.claude-vision-v2:0" });
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls.map((c) => decodeURIComponent(c.url.split("/model/")[1]!.split("/")[0]!)), ["anthropic.claude-test-v1:0", "apac.anthropic.claude-vision-v2:0", "anthropic.claude-test-v1:0"]);
  assert.match(r.out, /Model: anthropic\.claude-test-v1:0/);
  assert.match(r.out, /Model: apac\.anthropic\.claude-vision-v2:0/);
});

test("a quote that is not in the chat fails the quote check and exits 1; a reply out of schema fails the schema check", async () => {
  const invented = await smoke({ ...GOOD, chat_extract: { facts: [{ ...CHAT_FACTS.facts[0], quote: "we need 40 projectors" }] } });
  assert.equal(invented.code, 1);
  assert.match(invented.out, /Schema check: passed/);
  assert.match(invented.out, /Quote check: failed/);
  assert.match(invented.out, /Result: failed/);
  const shape = await smoke({ ...GOOD, chat_extract: { facts: [{ kind: "gossip", value: "x", quote: WINDOW_QUOTE, sourceId: "chat-window-1", confidence: "high" }] } });
  assert.equal(shape.code, 1);
  assert.match(shape.out, /Schema check: failed/);
  assertNothingSecret(invented.out + shape.out);
});

test("a card field not printed in its region fails the region check and exits 1", async () => {
  const r = await smoke({ ...GOOD, card_extract: { fields: [{ name: "phone", value: "+91 99999 01101", confidence: 0.9, region: "r1" }] } });
  assert.equal(r.code, 1);
  assert.match(r.out, /Text \(chat_extract\)[\s\S]*Quote check: passed/);
  assert.match(r.out, /Region check: failed/);
});

test("a refusal from Bedrock (no model access) fails both calls with its status and exits 1, printing no credential", async () => {
  const r = await smoke(GOOD, {}, 403);
  assert.equal(r.code, 1);
  assert.match(r.out, /status 403/);
  assert.match(r.out, /Schema check: not run/);
  assert.match(r.out, /Result: failed/);
  assertNothingSecret(r.out);
});

test("the repo's sample card has no printed words: an unreadable answer passes; a card of your own must give fields", async () => {
  const blank = { ...GOOD, card_read: { regions: [], unreadable: true } };
  const r = await smoke(blank);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /no printed text/);
  assert.equal(r.calls.length, 2, "card_extract is not called for an unreadable card, as in the capture job");
  const png = readFileSync(join(ROOT, "public", "icon-192.png"));
  const own = await smoke(blank, { cardPath: "/tmp/my-card.png" }, 200, () => new Uint8Array(png));
  assert.equal(own.code, 1);
  assert.match(own.out, /Result: failed/);
  const read = await smoke(GOOD, { cardPath: "/tmp/my-card.png" }, 200, () => new Uint8Array(png));
  assert.equal(read.code, 0, read.out);
});

// ---------- the image ----------

test("the smoke test imports nothing under tests/ (the image leaves tests/ out)", () => {
  const seen = new Set<string>();
  const todo = [join(ROOT, "scripts", "smoke", "bedrock-live.ts")];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(!file.startsWith(join(ROOT, "tests") + sep), `imports ${file}`);
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:from|import\()\s*["'](\.{1,2}\/[^"']+)["']/g)) todo.push(resolve(dirname(file), m[1]!));
  }
  assert.ok(seen.size > 5, "followed the imports");
});

test("the image ships scripts/ and prompts/: .dockerignore leaves them in and the Dockerfile copies the whole context", () => {
  const ignore = readFileSync(join(ROOT, ".dockerignore"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
  assert.ok(ignore.includes("tests"), "tests/ is left out of the image");
  for (const l of ignore) assert.ok(!/^\/?(scripts|prompts|src)(\/|$)|^\*\*\/?\*?\.ts$/.test(l), `.dockerignore drops ${l}`);
  const docker = readFileSync(join(ROOT, "Dockerfile"), "utf8");
  assert.match(docker, /^COPY \. \.$/m);
  assert.match(docker, /^COPY --from=build --chown=node:node \/app \.\/$/m);
});

// ---------- the host run ----------

test("the bedrock-smoke workflow is manual, on main, and runs the script in the web container with the instance role", () => {
  const wf = readFileSync(join(ROOT, ".github", "workflows", "bedrock-smoke.yml"), "utf8");
  assert.match(wf, /^on:\n {2}workflow_dispatch:\s*$/m, "manual only");
  assert.doesNotMatch(wf, /^\s+(push|pull_request|schedule):/m);
  assert.match(wf, /\[ "\$GITHUB_REF" = "refs\/heads\/main" \]/);
  assert.match(wf, /role\/actionpotential-github-deployer\$/, "the deploy role, no new one");
  assert.match(wf, /docker compose exec -T -e AWS_REGION=\\\(\$region\) -e AP_CREDENTIALS_SOURCE=ec2 web node --experimental-strip-types scripts\/smoke\/bedrock-live\.ts/);
  assert.doesNotMatch(wf, /AI_MODE=|SANDBOX_MODE=/, "it never switches the site's AI");
  assert.match(wf, /\[ "\$STATUS" = Success \]/, "fails when the script fails");
});
