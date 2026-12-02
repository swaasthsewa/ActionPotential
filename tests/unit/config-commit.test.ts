// APP_COMMIT (CR1-R54.1): the deployed commit each process writes with its heartbeat. Optional, default "unknown", and only
// the characters process_heartbeats.commit accepts (migration 0034).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ConfigError, parseEnv } from "../../src/platform/config/index.ts";

const good = {
  NODE_ENV: "test",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://app@localhost:5432/ap",
  AUTH_SECRET: "a".repeat(32),
  CONSENT_MASTER_KEY: "b".repeat(32),
};

test("APP_COMMIT defaults to unknown and takes a git sha or image tag", () => {
  assert.equal(parseEnv(good).get("APP_COMMIT"), "unknown");
  assert.equal(parseEnv({ ...good, APP_COMMIT: "" }).get("APP_COMMIT"), "unknown");
  assert.equal(parseEnv({ ...good, APP_COMMIT: " 32bde8a885d9 " }).get("APP_COMMIT"), "32bde8a885d9");
  assert.equal(parseEnv({ ...good, APP_COMMIT: "v1.2.3-rc_1" }).get("APP_COMMIT"), "v1.2.3-rc_1");
});

test("an APP_COMMIT the heartbeat table would refuse fails at start, without echoing the value", () => {
  for (const bad of ["-starts-with-dash", "has space", "a;b", "x".repeat(65)]) {
    assert.throws(
      () => parseEnv({ ...good, APP_COMMIT: bad }),
      (e: unknown) => e instanceof ConfigError && e.problems.some((p) => p.startsWith("APP_COMMIT must be")) && !e.message.includes(bad),
      bad,
    );
  }
});

test("docker-compose.yml passes the image tag as APP_COMMIT to web, worker and scheduler", () => {
  const compose = readFileSync("docker-compose.yml", "utf8");
  assert.equal(compose.match(/^ {6}APP_COMMIT: \$\{IMAGE_TAG:-unknown\}$/gm)?.length, 3);
  assert.match(readFileSync(".env.example", "utf8"), /^APP_COMMIT=$/m);
});
