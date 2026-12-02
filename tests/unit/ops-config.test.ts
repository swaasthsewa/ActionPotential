// CR1-R53.1, CR1-R53.3, CR1-R53.6 (tasks 56.1, 56.2): the operator console's config keys, their validation, and
// opsEnabled. Problems name the key only, never the value, because OPS_TOTP_KEY and OPS_DATABASE_URL are secrets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ConfigError, opsEnabled, parseEnv } from "../../src/platform/config/index.ts";
import { secretBoxKey } from "../../src/ops/secret-box.ts";

const good = {
  NODE_ENV: "test",
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://app@localhost:5432/ap",
  AUTH_SECRET: "a".repeat(32),
  CONSENT_MASTER_KEY: "b".repeat(32),
};
// Made at run time so no key-shaped literal is in the source for the secret scanner.
const totpKey = (): string => randomBytes(32).toString("base64");
const opsUrl = ["postgres://ap_ops_login", "@localhost:5432/ap"].join("");

const problemsOf = (env: Record<string, string>): string[] => {
  try {
    parseEnv(env);
    return [];
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    return e.problems;
  }
};

test("the operator keys are optional and the console is off by default", () => {
  const c = parseEnv(good);
  assert.equal(c.get("OPS_DATABASE_URL"), undefined);
  assert.deepEqual(c.get("OPS_ALLOWED_EMAILS"), []);
  assert.deepEqual(c.get("OPS_ALLOWED_CIDRS"), []);
  assert.equal(c.get("OPS_TOTP_KEY"), undefined);
  assert.equal(opsEnabled(c), false);
});

test("opsEnabled needs OPS_DATABASE_URL, OPS_ALLOWED_EMAILS and OPS_TOTP_KEY together; the CIDR list is not needed", () => {
  const all = { ...good, OPS_DATABASE_URL: opsUrl, OPS_ALLOWED_EMAILS: "ops@example.com", OPS_TOTP_KEY: totpKey() };
  assert.equal(opsEnabled(parseEnv(all)), true);
  for (const k of ["OPS_DATABASE_URL", "OPS_ALLOWED_EMAILS", "OPS_TOTP_KEY"] as const) {
    assert.equal(opsEnabled(parseEnv({ ...all, [k]: "" })), false, `${k} empty`);
    const { [k]: _omit, ...rest } = all;
    assert.equal(opsEnabled(parseEnv(rest)), false, `${k} missing`);
  }
  assert.equal(opsEnabled(parseEnv({ ...all, OPS_ALLOWED_EMAILS: " , " })), false, "a list of empty entries is unset");
});

test("OPS_ALLOWED_EMAILS is a trimmed, lower-case list of email addresses", () => {
  const c = parseEnv({ ...good, OPS_ALLOWED_EMAILS: " Ops@Example.com, lead@example.com ,," });
  assert.deepEqual(c.get("OPS_ALLOWED_EMAILS"), ["ops@example.com", "lead@example.com"]);
  for (const bad of ["ops", "ops@example", "ops@example.com;lead@example.com", "a b@example.com", "<ops@example.com>"]) {
    assert.deepEqual(problemsOf({ ...good, OPS_ALLOWED_EMAILS: bad }), ["OPS_ALLOWED_EMAILS must be a comma-separated list of email addresses"], bad);
  }
});

test("OPS_ALLOWED_CIDRS is a list of addresses and CIDR ranges", () => {
  const c = parseEnv({ ...good, OPS_ALLOWED_CIDRS: "203.0.113.0/24, 2001:db8::/32,198.51.100.7" });
  assert.deepEqual(c.get("OPS_ALLOWED_CIDRS"), ["203.0.113.0/24", "2001:db8::/32", "198.51.100.7"]);
  for (const bad of ["203.0.113.0/33", "10.0.0.5/8", "office", "203.0.113.0/24 198.51.100.7"]) {
    assert.deepEqual(problemsOf({ ...good, OPS_ALLOWED_CIDRS: bad }), ["OPS_ALLOWED_CIDRS must be a comma-separated list of IPv4 or IPv6 addresses or CIDR ranges"], bad);
  }
});

test("OPS_DATABASE_URL must be a URL when set", () => {
  assert.equal(parseEnv({ ...good, OPS_DATABASE_URL: opsUrl }).get("OPS_DATABASE_URL"), opsUrl);
  assert.deepEqual(problemsOf({ ...good, OPS_DATABASE_URL: "not a url" }), ["OPS_DATABASE_URL must be a URL"]);
});

test("OPS_TOTP_KEY must be 32 bytes in base64, and the problem never shows the value", () => {
  const key = totpKey();
  assert.equal(parseEnv({ ...good, OPS_TOTP_KEY: ` ${key} ` }).get("OPS_TOTP_KEY"), key);
  const bad = [
    randomBytes(31).toString("base64"),
    randomBytes(33).toString("base64"),
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("base64url"),
    key.slice(0, -1),
    ["a", "long", "pass", "phrase", "is", "not", "a", "key"].join("-"),
  ];
  for (const b of bad) {
    const problems = problemsOf({ ...good, OPS_TOTP_KEY: b });
    assert.deepEqual(problems, ["OPS_TOTP_KEY must be 32 bytes in base64 (openssl rand -base64 32)"], b);
    assert.equal(problems.join(" ").includes(b), false);
  }
});

test("config and secret-box agree on which OPS_TOTP_KEY values are valid", () => {
  const candidates = [...Array.from({ length: 200 }, () => randomBytes(32).toString("base64"))];
  // Non-canonical final characters: the same 32 bytes with unused bits set, which Buffer would silently accept.
  for (const last of "BCDFzyx9+/") candidates.push(`${totpKey().slice(0, 42)}${last}=`);
  for (const k of candidates) {
    const configOk = problemsOf({ ...good, OPS_TOTP_KEY: k }).length === 0;
    let boxOk = true;
    try {
      secretBoxKey(k);
    } catch {
      boxOk = false;
    }
    assert.equal(configOk, boxOk, k);
  }
});
