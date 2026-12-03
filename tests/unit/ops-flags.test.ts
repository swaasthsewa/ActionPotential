// CR-01 task 59.1 (CR1-R54.5; design "Flags view"): the Flags tab. Every flag set by SSM names a non-secret parameter that
// infra/parameters.json lists, as `<path>/<key>` (the Bedrock model ids too, CR2-R38.1); the settings the code fixes (the
// Transcribe model) say so instead; no
// secret key or secret value can appear; and the values read from the config. CR2-R16.1: the cost rates read in ₹ with Indian
// grouping. CR2-R8.2: the sign-up mode is the SIGNUP_OPEN parameter and says closed while it is false.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CODE_ONLY, flagsView, isSecretKey, parameterName, rupees, SSM_FLAGS, type ParameterManifest } from "../../src/views/ops-flags.ts";
import { parseEnv } from "../../src/platform/config/index.ts";
import { DEFAULT_TEXT_MODEL_ID, DEFAULT_VISION_MODEL_ID } from "../../src/platform/ai-live/bedrock.ts";

const manifest = JSON.parse(readFileSync(new URL("../../infra/parameters.json", import.meta.url), "utf8")) as ParameterManifest;

const SECRET_MARK = "secret-marker-value-0123456789abcdef0123456789";
const env = {
  NODE_ENV: "production",
  APP_BASE_URL: "https://ops.example.com",
  DATABASE_URL: `postgres://u:${SECRET_MARK}@db.example.com/x`,
  AUTH_SECRET: SECRET_MARK,
  CONSENT_MASTER_KEY: SECRET_MARK,
  MCP_KEY_PEPPER: SECRET_MARK,
  AI_TEXT_API_KEY: SECRET_MARK,
  OPS_TOTP_KEY: "Y2lfb25seV9vcHNfdG90cF9rZXlfbm90X3NlY3JldCE=",
  OPS_DATABASE_URL: `postgres://ops:${SECRET_MARK}@db.example.com/x`,
  DEMO_ENABLED: "true",
  AI_MODE: "live",
  SANDBOX_MODE: "false",
  AI_DAILY_TOKEN_BUDGET: "250000",
  AI_COST_PER_1K_INPUT_INR: "0.25",
  AI_COST_PER_1K_OUTPUT_INR: "1.25",
};

const rows = (config = parseEnv(env)) => flagsView(config, manifest).groups.flatMap((g) => g.rows);

test("every flag set by SSM names a non-secret parameter the manifest lists, as the infra maps it", () => {
  const ssm = rows().filter((r) => r.source.kind === "ssm");
  assert.deepEqual(ssm.map((r) => r.key).sort(), [...SSM_FLAGS].sort());
  for (const r of ssm) {
    const entry = manifest.parameters.find((p) => p.name === r.key);
    assert.ok(entry, `${r.key} is in infra/parameters.json`);
    assert.equal(entry.secret, false, `${r.key} is not a secret`);
    assert.deepEqual(r.source, { kind: "ssm", parameter: `/actionpotential/${r.key}` });
    assert.equal(r.setBy, `/actionpotential/${r.key}`);
  }
});

test("the settings the code fixes say that no parameter sets them", () => {
  const fixed = rows().filter((r) => r.source.kind === "code");
  // The Bedrock model ids are SSM parameters since CR2-R38.1; only the Transcribe model stays fixed in the code.
  assert.deepEqual(fixed.map((r) => r.key), ["SPEECH_MODEL_ID"]);
  for (const r of fixed) {
    assert.ok(r.setBy.startsWith(CODE_ONLY), r.key);
    assert.equal(manifest.parameters.some((p) => p.name === r.key), false, `${r.key} is not a parameter`);
  }
});

test("no secret key or value is shown", () => {
  const all = rows();
  const text = JSON.stringify(all);
  assert.ok(!text.includes(SECRET_MARK));
  for (const p of manifest.parameters.filter((e) => e.secret)) assert.ok(!all.some((r) => r.key === p.name), `${p.name} is not listed`);
  // A key the manifest marks secret is dropped even if it were in the list.
  const marked: ParameterManifest = { path: "/actionpotential", parameters: manifest.parameters.map((p) => (p.name === "AI_MODE" ? { ...p, secret: true } : p)) };
  assert.equal(isSecretKey(marked, "AI_MODE"), true);
  assert.equal(parameterName(marked, "AI_MODE"), null);
  assert.ok(!flagsView(parseEnv(env), marked).groups.flatMap((g) => g.rows).some((r) => r.key === "AI_MODE"));
});

test("the values come from the config", () => {
  const byKey = new Map(rows().map((r) => [r.key, r.value]));
  assert.equal(byKey.get("DEMO_ENABLED"), "On (true)");
  assert.equal(byKey.get("AI_MODE"), "live");
  assert.equal(byKey.get("SANDBOX_MODE"), "Off (false)");
  assert.equal(byKey.get("AI_DAILY_TOKEN_BUDGET"), "2,50,000 tokens");
  assert.equal(byKey.get("AI_COST_PER_1K_INPUT_INR"), "₹0.25 per 1,000 tokens");
  assert.equal(byKey.get("SIGNUP_OPEN"), "Closed (false)", "SIGNUP_OPEN defaults to false");
  assert.equal(byKey.get("AI_TEXT_MODEL_ID"), DEFAULT_TEXT_MODEL_ID);
  assert.equal(byKey.get("AI_VISION_MODEL_ID"), DEFAULT_VISION_MODEL_ID);
  const set = new Map(rows(parseEnv({ ...env, AI_TEXT_MODEL_ID: "global.anthropic.claude-haiku-4-5-20251001-v1:0" })).map((r) => [r.key, r.value]));
  assert.equal(set.get("AI_TEXT_MODEL_ID"), "global.anthropic.claude-haiku-4-5-20251001-v1:0");
  assert.equal(flagsView(parseEnv(env), manifest).aiLive, true);
  const sandbox = flagsView(parseEnv({ ...env, SANDBOX_MODE: "true" }), manifest);
  assert.equal(sandbox.aiLive, false);
  assert.match(sandbox.groups.find((g) => g.id === "fixed")?.rows[0]?.note ?? "", /^Not in use now/);
});

test("parameterName joins the path and the key with one slash", () => {
  assert.equal(parameterName({ path: "/ap/", parameters: [{ name: "AI_MODE", secret: false }] }, "AI_MODE"), "/ap/AI_MODE");
  assert.equal(parameterName({ path: "/ap", parameters: [] }, "AI_MODE"), null);
});

test("CR2-R16.1: a cost rate reads in rupees with the ₹ sign and Indian grouping, never Rs", () => {
  assert.deepEqual([rupees(0), rupees(0.25), rupees(0.0025), rupees(1500), rupees(1234.5)], [
    "₹0 per 1,000 tokens",
    "₹0.25 per 1,000 tokens",
    "₹0.0025 per 1,000 tokens",
    "₹1,500 per 1,000 tokens",
    "₹1,234.5 per 1,000 tokens",
  ]);
  assert.ok(!JSON.stringify(rows()).includes("Rs "));
});

test("CR2-R8.2: the sign-up mode row follows SIGNUP_OPEN and invites no sign-up while it is false", () => {
  const signUp = (v: string | undefined) => rows(parseEnv(v === undefined ? env : { ...env, SIGNUP_OPEN: v })).find((r) => r.key === "SIGNUP_OPEN");
  const closed = signUp(undefined);
  assert.equal(closed?.label, "Sign-up mode");
  assert.equal(closed?.value, "Closed (false)");
  assert.match(closed?.note ?? "", /^Nobody can create a workspace at \/signup\./);
  const open = signUp("true");
  assert.equal(open?.value, "Open (true)");
  assert.match(open?.note ?? "", /^Anyone may create a workspace at \/signup/);
});
