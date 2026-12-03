import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv, assertWebConfig, ConfigError } from "../../src/platform/config/index.ts";
import noEnv from "../../eslint-rules/no-process-env.js";
import noRawDate from "../../eslint-rules/no-raw-date.js";

const good = {
  NODE_ENV: "test",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://app@localhost:5432/ap",
  AUTH_SECRET: "a".repeat(32),
  CONSENT_MASTER_KEY: "b".repeat(32),
};

test("a valid environment parses with defaults", () => {
  const c = parseEnv(good);
  assert.equal(c.get("AI_MODE"), "simulator");
  assert.equal(c.get("SANDBOX_MODE"), true);
  assert.equal(c.get("DEMO_ENABLED"), false);
  assert.equal(c.get("AI_DAILY_TOKEN_BUDGET"), 100000);
});

test("a missing variable fails at start and names it", () => {
  const { CONSENT_MASTER_KEY: _omit, ...rest } = good;
  assert.throws(() => parseEnv(rest), (e: unknown) => e instanceof ConfigError && e.problems.includes("CONSENT_MASTER_KEY is required"));
});

test("bad values are reported together", () => {
  try {
    parseEnv({ ...good, NODE_ENV: "staging", APP_BASE_URL: "nope", AUTH_SECRET: "short" });
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    assert.equal(e.problems.length, 3);
  }
});

test("the Web process refuses to start without AUTH_DATABASE_URL", () => {
  assert.throws(() => assertWebConfig(parseEnv(good)), (e: unknown) => e instanceof ConfigError && e.problems.includes("AUTH_DATABASE_URL is required for the Web process"));
  assert.doesNotThrow(() => assertWebConfig(parseEnv({ ...good, AUTH_DATABASE_URL: "postgres://web@localhost:5432/ap" })));
});

test(".env.example lists every variable the schema reads", () => {
  const example = readFileSync(".env.example", "utf8");
  const keys = ["NODE_ENV", "APP_BASE_URL", "SANDBOX_MODE", "DATABASE_URL", "DATABASE_MIGRATION_URL", "AUTH_DATABASE_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "AWS_REGION", "S3_BUCKET", "AI_MODE", "AI_TEXT_API_KEY", "AI_VISION_API_KEY", "AI_SPEECH_API_KEY", "AI_TEXT_MODEL_ID", "AI_VISION_MODEL_ID", "AI_DAILY_TOKEN_BUDGET", "DEMO_ENABLED", "SIGNUP_OPEN", "MCP_KEY_PEPPER", "PUBLIC_CONTACT_EMAIL", "OPS_DATABASE_URL", "OPS_ALLOWED_EMAILS", "OPS_ALLOWED_CIDRS", "OPS_TOTP_KEY"];
  for (const k of keys) assert.match(example, new RegExp(`^${k}=`, "m"));
});

// CR1-R52.5: /pricing shows the contact from config. It is optional, and only a plain address is accepted, because it goes
// into a public page and a mailto: link.
test("PUBLIC_CONTACT_EMAIL is optional and must be a plain email address", () => {
  assert.equal(parseEnv(good).get("PUBLIC_CONTACT_EMAIL"), undefined);
  assert.equal(parseEnv({ ...good, PUBLIC_CONTACT_EMAIL: " sales@example.com " }).get("PUBLIC_CONTACT_EMAIL"), "sales@example.com");
  for (const bad of ["sales", "sales@example", "a b@example.com", "sales@example.com?cc=x@example.com", "<sales@example.com>", `${"a".repeat(250)}@example.com`]) {
    assert.throws(() => parseEnv({ ...good, PUBLIC_CONTACT_EMAIL: bad }), (e: unknown) => e instanceof ConfigError && e.problems.includes("PUBLIC_CONTACT_EMAIL must be an email address"), bad);
  }
});

// Minimal rule harness: build the visitor with a fake context and feed it hand-made AST nodes.
function run(rule: { create(c: unknown): Record<string, (n: unknown) => void> }, filename: string, type: string, node: unknown): number {
  let reports = 0;
  const visitors = rule.create({ filename, report: () => reports++ });
  visitors[type]?.(node);
  return reports;
}
const id = (name: string) => ({ type: "Identifier", name });
const member = (o: string, p: string) => ({ type: "MemberExpression", object: id(o), property: id(p) });

test("no-process-env flags process.env outside the config module only", () => {
  assert.equal(run(noEnv, "src/modules/x/index.ts", "MemberExpression", member("process", "env")), 1);
  assert.equal(run(noEnv, "src/modules/x/index.ts", "MemberExpression", member("process", "cwd")), 0);
  assert.equal(run(noEnv, "src/platform/config/index.ts", "MemberExpression", member("process", "env")), 0);
});

test("no-raw-date flags Date.now() and new Date() outside the clock module only", () => {
  const now = { type: "CallExpression", callee: member("Date", "now"), arguments: [] };
  const bare = { type: "NewExpression", callee: id("Date"), arguments: [] };
  const withArg = { type: "NewExpression", callee: id("Date"), arguments: [{}] };
  assert.equal(run(noRawDate, "src/modules/x.ts", "CallExpression", now), 1);
  assert.equal(run(noRawDate, "src/modules/x.ts", "NewExpression", bare), 1);
  assert.equal(run(noRawDate, "src/modules/x.ts", "NewExpression", withArg), 0);
  assert.equal(run(noRawDate, "src/platform/clock/index.ts", "CallExpression", now), 0);
});

test("loadConfig reads the process environment and ecsCredentialsUriFromEnv treats empty as unset", async () => {
  const { loadConfig, ecsCredentialsUriFromEnv } = await import("../../src/platform/config/index.ts");
  const keys = ["NODE_ENV", "APP_BASE_URL", "DATABASE_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    Object.assign(process.env, { NODE_ENV: "test", APP_BASE_URL: "http://localhost:3000", DATABASE_URL: "postgres://u:p@db.test/db", AUTH_SECRET: "a".repeat(32), CONSENT_MASTER_KEY: "b".repeat(32), AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "" });
    assert.equal(loadConfig().get("DATABASE_URL"), "postgres://u:p@db.test/db");
    assert.equal(ecsCredentialsUriFromEnv(), undefined);
    process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI = "/v2/creds";
    assert.equal(ecsCredentialsUriFromEnv(), "/v2/creds");
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test("ec2CredentialsFromEnv is true only for AP_CREDENTIALS_SOURCE=ec2", async () => {
  const { ec2CredentialsFromEnv } = await import("../../src/platform/config/index.ts");
  const saved = process.env.AP_CREDENTIALS_SOURCE;
  try {
    delete process.env.AP_CREDENTIALS_SOURCE;
    assert.equal(ec2CredentialsFromEnv(), false);
    process.env.AP_CREDENTIALS_SOURCE = "ec2";
    assert.equal(ec2CredentialsFromEnv(), true);
  } finally {
    if (saved === undefined) delete process.env.AP_CREDENTIALS_SOURCE; else process.env.AP_CREDENTIALS_SOURCE = saved;
  }
});

// CR-02 W3-L4 (CR2-R38.1, CR-A03): the model ids come from config, default to the India Claude Haiku 4.5 profile, and only a
// model id, profile id or ARN is accepted.
test("AI_TEXT_MODEL_ID and AI_VISION_MODEL_ID default to the India profile and refuse anything that is not a model id", () => {
  assert.equal(parseEnv(good).get("AI_TEXT_MODEL_ID"), "in.anthropic.claude-haiku-4-5-20251001-v1:0");
  assert.equal(parseEnv(good).get("AI_VISION_MODEL_ID"), "in.anthropic.claude-haiku-4-5-20251001-v1:0");
  assert.equal(parseEnv({ ...good, AI_TEXT_MODEL_ID: " global.anthropic.claude-haiku-4-5-20251001-v1:0 " }).get("AI_TEXT_MODEL_ID"), "global.anthropic.claude-haiku-4-5-20251001-v1:0");
  for (const bad of ["claude", "../x", "a b.c"]) {
    assert.throws(() => parseEnv({ ...good, AI_VISION_MODEL_ID: bad }), (e: unknown) => e instanceof ConfigError && e.problems.includes("AI_VISION_MODEL_ID must be a Bedrock model id, inference profile id or ARN"), bad);
  }
});
