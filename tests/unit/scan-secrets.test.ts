import { test } from "node:test";
import assert from "node:assert/strict";
import { scanDiff, scanText } from "../../scripts/scan-secrets.ts";

// Fake keys are assembled at runtime so this file does not trip the scan itself.
const aws = "AKIA" + "ABCDEFGHIJKLMNOP";
const sk = "sk-" + "a1b2c3d4e5f6g7h8i9j0k1l2";
const gh = "ghp_" + "a".repeat(36);
const pem = "-----BEGIN " + "RSA PRIVATE KEY-----";

const rule = (f: string, t: string) => scanText(f, t).map((x) => x.rule);

test("planted secrets are blocked", () => {
  assert.deepEqual(rule("src/a.ts", `const k = "${aws}";`), ["aws-access-key"]);
  assert.deepEqual(rule("src/a.ts", `key ${sk}`), ["openai-style-key"]);
  assert.deepEqual(rule("src/a.ts", gh), ["github-token"]);
  assert.deepEqual(rule("src/a.ts", pem), ["private-key"]);
  assert.deepEqual(rule("src/a.ts", "pass" + 'word = "hunter2hunter2hunter2"'), ["generic-secret"]);
});

test("clean code and env references pass", () => {
  assert.deepEqual(scanText("src/a.ts", "const k = process.env.OPENAI_API_KEY;\nconst n = 5;"), []);
  assert.deepEqual(scanText("src/a.ts", 'password = "short"'), []);
});

test("real-looking contact data in fixtures and seed fails", () => {
  assert.deepEqual(rule("tests/fixtures/a.json", '{"p":"+91 98765 43210"}'), ["non-reserved-phone"]);
  assert.deepEqual(rule("seed/people.json", '{"e":"priya@gmail.com"}'), ["non-reserved-email-domain"]);
});

test("reserved contact data in fixtures passes", () => {
  assert.deepEqual(scanText("tests/fixtures/a.json", '{"p":"+91 99999 01234","e":"a@example.com","f":"b@mail.test"}'), []);
});

test("contact data outside fixtures and seed is not flagged", () => {
  assert.deepEqual(scanText("docs/a.md", "ask priya@gmail.com"), []);
});

test("staged diff reports only added lines with file and line", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,1 +10,2 @@",
    `-old ${aws}`,
    "+fine",
    `+const k = "${aws}";`,
  ].join("\n");
  assert.deepEqual(scanDiff(diff), [{ file: "src/a.ts", line: 11, rule: "aws-access-key" }]);
});
