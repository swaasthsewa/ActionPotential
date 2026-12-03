// Bedrock adapter (AC-R28.1a, CR-A01); CR-02 W3-L4 (CR2-R38.1, CR-A02, CR-A03): the India Claude Haiku 4.5 profile by default,
// the model id checked, each purpose's maxOutputTokens sent as maxTokens, and partial usage reported as unknown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBedrockText, createBedrockVision, BedrockError, DEFAULT_MAX_TOKENS, DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID, usageOf } from "../../src/platform/ai-live/bedrock.ts";
import { INDIA_HAIKU_4_5_PROFILE, isModelId } from "../../src/platform/ai-live/models.ts";
import { bedrockFactories } from "../../src/composition.ts";
import { parseEnv } from "../../src/platform/config/index.ts";

const creds = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret", sessionToken: "tok" };
const now = () => new Date("2026-12-16T10:20:30.000Z");

interface Seen { url: string; method?: string; headers: Record<string, string>; body: string }
function fakeFetch(reply: unknown, status = 200): { fetch: (u: string, i?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>; seen: Seen[] } {
  const seen: Seen[] = [];
  return {
    seen,
    fetch: async (url, init) => {
      seen.push({ url, method: init?.method, headers: init?.headers ?? {}, body: init?.body ?? "" });
      return new Response(JSON.stringify(reply), { status });
    },
  };
}
const ok = (text: string) => ({ output: { message: { content: [{ text }] } }, usage: { totalTokens: 42 } });

test("text adapter posts a signed converse request and parses the JSON reply", async () => {
  const f = fakeFetch(ok('{"facts":[]}'));
  const t = createBedrockText({ region: "ap-south-1", credentials: creds, fetch: f.fetch, now });
  const r = await t.generate({ purpose: "card_extract", system: "SYS", data: "DATA" });
  assert.equal(t.kind, "live");
  assert.deepEqual(r, { output: { facts: [] }, tokens: 42 });
  const s = f.seen[0]!;
  // The default is Claude Haiku 4.5 through the India inference profile (Claude 3 Haiku ended in ap-south-1, CR-A03).
  assert.equal(s.url, "https://bedrock-runtime.ap-south-1.amazonaws.com/model/in.anthropic.claude-haiku-4-5-20251001-v1%3A0/converse");
  assert.equal(t.model, INDIA_HAIKU_4_5_PROFILE);
  assert.equal(s.method, "POST");
  assert.match(s.headers.authorization!, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261216\/ap-south-1\/bedrock\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$/);
  assert.equal(s.headers["x-amz-date"], "20261216T102030Z");
  assert.equal(s.headers["x-amz-security-token"], "tok");
  assert.equal(s.headers["content-type"], "application/json");
  const body = JSON.parse(s.body);
  assert.deepEqual(body.system, [{ text: "SYS" }]);
  assert.deepEqual(body.messages, [{ role: "user", content: [{ text: "DATA" }] }]);
  assert.equal(body.inferenceConfig.temperature, 0);
});

test("signature is deterministic and changes with the body", async () => {
  const sig = async (data: string) => {
    const f = fakeFetch(ok("{}"));
    await createBedrockText({ region: "us-east-1", credentials: creds, fetch: f.fetch, now }).generate({ purpose: "p", system: "s", data });
    return f.seen[0]!.headers.authorization;
  };
  assert.equal(await sig("a"), await sig("a"));
  assert.notEqual(await sig("a"), await sig("b"));
});

test("credentials may be an async provider and a code fence around the JSON is tolerated", async () => {
  const f = fakeFetch(ok('```json\n{"a":1}\n```'));
  const t = createBedrockText({ region: "us-east-1", credentials: async () => creds, modelId: "m.x", fetch: f.fetch, now });
  assert.deepEqual((await t.generate({ purpose: "p", system: "s", data: "d" })).output, { a: 1 });
  assert.match(f.seen[0]!.url, /\/model\/m\.x\/converse$/);
});

test("errors carry the status only, and a non-JSON reply is refused without echoing it", async () => {
  const bad = createBedrockText({ region: "r", credentials: creds, fetch: fakeFetch({ message: "SECRET" }, 403).fetch, now });
  await assert.rejects(bad.generate({ purpose: "p", system: "s", data: "d" }), (e: unknown) => e instanceof BedrockError && e.status === 403 && !e.message.includes("SECRET"));
  const prose = createBedrockText({ region: "r", credentials: creds, fetch: fakeFetch(ok("my secret prose")).fetch, now });
  await assert.rejects(prose.generate({ purpose: "p", system: "s", data: "d" }), (e: unknown) => e instanceof Error && !e.message.includes("prose"));
});

test("vision adapter sends the image as base64 with the detected format", async () => {
  const f = fakeFetch(ok('{"facts":[]}'));
  const v = createBedrockVision({ region: "ap-south-1", credentials: creds, fetch: f.fetch, now });
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const r = await v.read({ purpose: "card_extract", system: "SYS", image: png });
  assert.equal(r.tokens, 42);
  const body = JSON.parse(f.seen[0]!.body);
  assert.deepEqual(body.messages[0].content, [{ image: { format: "png", source: { bytes: Buffer.from(png).toString("base64") } } }]);
  await assert.rejects(v.read({ purpose: "p", system: "s", image: new Uint8Array([1, 2, 3, 4, 5]) }), /unsupported image format/);
});

test("composition supplies Bedrock factories only for live mode with region and credentials", () => {
  const base = { NODE_ENV: "test", APP_BASE_URL: "https://a.example.com", DATABASE_URL: "postgres://u:p@db.test:5432/d", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32) };
  const pick = (env: Record<string, string>, extra: { s3Credentials?: typeof creds } = {}) =>
    bedrockFactories({ config: parseEnv({ ...base, ...env }), ...extra } as never);
  assert.deepEqual(Object.keys(pick({ AI_MODE: "simulator", AWS_REGION: "r" }, { s3Credentials: creds })), []);
  assert.deepEqual(Object.keys(pick({ AI_MODE: "live" }, { s3Credentials: creds })), []);
  assert.deepEqual(Object.keys(pick({ AI_MODE: "live", AWS_REGION: "r" })), []);
  const f = pick({ AI_MODE: "live", AWS_REGION: "r" }, { s3Credentials: creds });
  assert.equal(f.text!().kind, "live");
  assert.equal(f.vision!().kind, "live");
});

test("the default text and vision models are the India Claude Haiku 4.5 profile, and a configured id is used as given (CR2-R38.1)", async () => {
  assert.equal(DEFAULT_TEXT_MODEL_ID, "in.anthropic.claude-haiku-4-5-20251001-v1:0");
  assert.equal(DEFAULT_VISION_MODEL_ID, DEFAULT_TEXT_MODEL_ID);
  const f = fakeFetch(ok("{}"));
  const arn = "arn:aws:bedrock:ap-south-1:111111111111:inference-profile/in.anthropic.claude-haiku-4-5-20251001-v1:0";
  const v = createBedrockVision({ region: "ap-south-1", credentials: creds, modelId: arn, fetch: f.fetch, now });
  assert.equal(v.model, arn);
  await v.read({ purpose: "card_read", system: "s", image: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) });
  assert.equal(f.seen[0]!.url, `https://bedrock-runtime.ap-south-1.amazonaws.com/model/${encodeURIComponent(arn)}/converse`);
});

test("a model id that is not a model id, profile id or ARN is refused when the adapter is built", () => {
  for (const bad of ["", "claude", "../../admin", "a..b.c", "anthropic.claude?x=1", "anthropic.claude/../x", "x".repeat(300), "anthropic.claude 3"]) {
    assert.equal(isModelId(bad), false, bad);
    assert.throws(() => createBedrockText({ region: "r", credentials: creds, modelId: bad }), /not a model id/, bad);
  }
  for (const good of ["anthropic.claude-3-haiku-20240307-v1:0", INDIA_HAIKU_4_5_PROFILE, "global.anthropic.claude-haiku-4-5-20251001-v1:0", "apac.amazon.nova-lite-v1:0", "arn:aws:bedrock:ap-south-1:111111111111:application-inference-profile/abc123"]) {
    assert.equal(isModelId(good), true, good);
  }
});

test("each call sends its purpose's maxOutputTokens as maxTokens, else the adapter's default (CR2-R38.1, CR-A02)", async () => {
  const f = fakeFetch(ok("{}"));
  const limits = { chat_extract: 2000, card_read: 1000, stall_reason: 300 };
  const t = createBedrockText({ region: "r", credentials: creds, outputLimits: limits, fetch: f.fetch, now });
  const v = createBedrockVision({ region: "r", credentials: creds, outputLimits: limits, fetch: f.fetch, now });
  await t.generate({ purpose: "chat_extract", system: "s", data: "d" });
  await t.generate({ purpose: "stall_reason", system: "s", data: "d" });
  await t.generate({ purpose: "unknown_purpose", system: "s", data: "d" });
  await v.read({ purpose: "card_read", system: "s", image: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]) });
  const sent = f.seen.map((x) => JSON.parse(x.body).inferenceConfig.maxTokens);
  assert.deepEqual(sent, [2000, 300, DEFAULT_MAX_TOKENS, 1000]);
  // An explicit maxTokens is the fallback for purposes without a limit; a limit that is not a whole positive number is ignored.
  const g = fakeFetch(ok("{}"));
  const u = createBedrockText({ region: "r", credentials: creds, maxTokens: 700, outputLimits: { bad: 0, worse: 1.5 }, fetch: g.fetch, now });
  for (const purpose of ["bad", "worse", "other", "__proto__"]) await u.generate({ purpose, system: "s", data: "d" });
  assert.deepEqual(g.seen.map((x) => JSON.parse(x.body).inferenceConfig.maxTokens), [700, 700, 700, 700]);
});

test("usage that is missing or partial is reported as 0 tokens with no split, so the Gateway keeps the reservation (CR-A03)", async () => {
  assert.deepEqual(usageOf({ totalTokens: 42, inputTokens: 30, outputTokens: 12 }), { tokens: 42, inputTokens: 30, outputTokens: 12 });
  assert.deepEqual(usageOf({ inputTokens: 30, outputTokens: 12 }), { tokens: 42, inputTokens: 30, outputTokens: 12 });
  assert.deepEqual(usageOf({ totalTokens: 42 }), { tokens: 42 });
  assert.deepEqual(usageOf({ totalTokens: 42, inputTokens: 1, outputTokens: 1 }), { tokens: 42 }, "a split that does not add up is not passed on");
  for (const u of [undefined, {}, { inputTokens: 30 }, { outputTokens: 12 }, { totalTokens: -1 }, { totalTokens: 1.5 }, { totalTokens: "42" }, { inputTokens: "30", outputTokens: 12 }, { totalTokens: 0 }]) {
    assert.deepEqual(usageOf(u as never), { tokens: 0 }, JSON.stringify(u));
  }
  const f = fakeFetch({ output: { message: { content: [{ text: "{}" }] } } });
  assert.deepEqual(await createBedrockText({ region: "r", credentials: creds, fetch: f.fetch, now }).generate({ purpose: "p", system: "s", data: "d" }), { output: {}, tokens: 0 });
});

test("composition builds Bedrock with the configured model ids and each purpose's maxOutputTokens (CR2-R38.1)", async () => {
  const base = { NODE_ENV: "test", APP_BASE_URL: "https://a.example.com", DATABASE_URL: "postgres://u:p@db.test:5432/d", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32), AI_MODE: "live", AWS_REGION: "ap-south-1" };
  const f = fakeFetch(ok("{}"));
  const live = bedrockFactories({ config: parseEnv({ ...base, AI_VISION_MODEL_ID: "global.anthropic.claude-haiku-4-5-20251001-v1:0" }), s3Credentials: creds, bedrock: { fetch: f.fetch, now } });
  assert.equal(live.text!().model, INDIA_HAIKU_4_5_PROFILE);
  assert.equal(live.vision!().model, "global.anthropic.claude-haiku-4-5-20251001-v1:0");
  await live.text!().generate({ purpose: "revival_draft", system: "s", data: "d" });
  const shipped = JSON.parse((await import("node:fs")).readFileSync(new URL("../../prompts/revival_draft/budget.json", import.meta.url), "utf8")) as { maxOutputTokens: number };
  assert.equal(JSON.parse(f.seen[0]!.body).inferenceConfig.maxTokens, shipped.maxOutputTokens);
});
