import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv, ConfigError } from "../../src/platform/config/index.ts";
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
    parseEnv({ ...good, NODE_ENV: "staging", APP_BASE_URL: "nope", AUTH_SECRET: "short", AI_MODE: "live" });
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    assert.equal(e.problems.length, 4);
  }
});

test(".env.example lists every variable the schema reads", () => {
  const example = readFileSync(".env.example", "utf8");
  const keys = ["NODE_ENV", "APP_BASE_URL", "SANDBOX_MODE", "DATABASE_URL", "DATABASE_MIGRATION_URL", "AUTH_SECRET", "CONSENT_MASTER_KEY", "AWS_REGION", "S3_BUCKET", "AI_MODE", "AI_TEXT_API_KEY", "AI_VISION_API_KEY", "AI_SPEECH_API_KEY", "AI_DAILY_TOKEN_BUDGET", "DEMO_ENABLED", "MCP_KEY_PEPPER"];
  for (const k of keys) assert.match(example, new RegExp(`^${k}=`, "m"));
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
