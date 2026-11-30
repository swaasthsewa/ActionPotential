import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "../../src/platform/config/index.ts";
import { selectPorts, type AiTextPort, type AiVisionPort, type StoragePort } from "../../src/platform/ports/index.ts";
import { SimulatorStorage, SimulatorText } from "../../src/platform/simulators/index.ts";

const base = {
  NODE_ENV: "test",
  APP_BASE_URL: "https://app.example.com",
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  AUTH_SECRET: "a".repeat(32),
  CONSENT_MASTER_KEY: "b".repeat(32),
};
const liveText: AiTextPort = { kind: "live", generate: async () => ({ output: {}, tokens: 1 }) };
const liveVision: AiVisionPort = { kind: "live", read: async () => ({ output: {}, tokens: 1 }) };
const s3: StoragePort = { kind: "s3", presignPut: async () => "", get: async () => null, delete: async () => {} };
const adapters = { text: () => liveText, vision: () => liveVision, storage: () => s3 };

test("sandbox mode selects simulators even when AI_MODE is live", () => {
  const cfg = parseEnv({ ...base, SANDBOX_MODE: "true", AI_MODE: "live", AI_TEXT_API_KEY: "k".repeat(20), AI_VISION_API_KEY: "k".repeat(20) });
  const p = selectPorts(cfg, adapters);
  assert.equal(p.text.kind, "simulator");
  assert.equal(p.vision.kind, "simulator");
});

test("live AI is used only when switched on and not sandbox", () => {
  const cfg = parseEnv({ ...base, SANDBOX_MODE: "false", AI_MODE: "live", AI_TEXT_API_KEY: "k".repeat(20), AI_VISION_API_KEY: "k".repeat(20) });
  const p = selectPorts(cfg, adapters);
  assert.equal(p.text.kind, "live");
  assert.equal(p.vision.kind, "live");
});

test("simulator mode or a missing key keeps the simulator", () => {
  assert.equal(selectPorts(parseEnv({ ...base, SANDBOX_MODE: "false", AI_MODE: "simulator" }), adapters).text.kind, "simulator");
  const noVisionKey = parseEnv({ ...base, SANDBOX_MODE: "false", AI_MODE: "live", AI_TEXT_API_KEY: "k".repeat(20) });
  const p = selectPorts(noVisionKey, adapters);
  assert.equal(p.text.kind, "live");
  assert.equal(p.vision.kind, "simulator");
});

test("storage uses S3 only in production with a bucket, otherwise the simulator", () => {
  assert.equal(selectPorts(parseEnv({ ...base, NODE_ENV: "production", S3_BUCKET: "b" }), adapters).storage.kind, "s3");
  assert.equal(selectPorts(parseEnv({ ...base, NODE_ENV: "production" }), adapters).storage.kind, "simulator");
  assert.equal(selectPorts(parseEnv({ ...base, S3_BUCKET: "b" }), adapters).storage.kind, "simulator");
});

test("simulators are deterministic and storage round-trips in memory", async () => {
  const t = new SimulatorText({ card_extract: { facts: [{ quote: "x" }] } });
  const a = await t.generate({ purpose: "card_extract", system: "s", data: "d" });
  const b = await t.generate({ purpose: "card_extract", system: "s", data: "d" });
  assert.deepEqual(a, b);
  const s = new SimulatorStorage();
  s.put("k", new Uint8Array([1, 2]));
  assert.deepEqual(await s.get("k"), new Uint8Array([1, 2]));
  await s.delete("k");
  assert.equal(await s.get("k"), null);
});
