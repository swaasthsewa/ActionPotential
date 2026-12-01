import { test } from "node:test";
import assert from "node:assert/strict";
import { createBedrockText, createBedrockVision, BedrockError } from "../../src/platform/ai-live/bedrock.ts";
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
  assert.equal(s.url, "https://bedrock-runtime.ap-south-1.amazonaws.com/model/anthropic.claude-3-haiku-20240307-v1%3A0/converse");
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
  const base = { NODE_ENV: "test", APP_BASE_URL: "https://a.example.com", DATABASE_URL: "postgres://u:p@h:5432/d", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32) };
  const pick = (env: Record<string, string>, extra: { s3Credentials?: typeof creds } = {}) =>
    bedrockFactories({ config: parseEnv({ ...base, ...env }), ...extra } as never);
  assert.deepEqual(Object.keys(pick({ AI_MODE: "simulator", AWS_REGION: "r" }, { s3Credentials: creds })), []);
  assert.deepEqual(Object.keys(pick({ AI_MODE: "live" }, { s3Credentials: creds })), []);
  assert.deepEqual(Object.keys(pick({ AI_MODE: "live", AWS_REGION: "r" })), []);
  const f = pick({ AI_MODE: "live", AWS_REGION: "r" }, { s3Credentials: creds });
  assert.equal(f.text!().kind, "live");
  assert.equal(f.vision!().kind, "live");
});
