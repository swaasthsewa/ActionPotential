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

// CR2-R45.2 (W3-Z2): only the process.env span is skipped, and a password inside a URL is caught.
test("CR2-R45.2: a key on the same line as a process.env read is still found", () => {
  assert.deepEqual(rule("src/a.ts", `const k = process.env.OPENAI_API_KEY ?? "${sk}";`), ["openai-style-key"]);
  assert.deepEqual(rule("src/a.ts", `const k = process.env["AWS_KEY"] || "${aws}";`), ["aws-access-key"]);
  assert.deepEqual(rule(".github/workflows/ci.yml", `  token: \${{ secrets.GH }} # ${gh}`), ["github-token"]);
  // The span alone is still not a finding.
  assert.deepEqual(rule("src/a.ts", "const password = process.env.DB_PASSWORD;"), []);
  assert.deepEqual(rule(".github/workflows/ci.yml", "  password: ${{ secrets.DB_PASSWORD }}"), []);
  assert.deepEqual(rule("scripts/a.sh", "export TOKEN=$TOKEN"), []);
});

test("CR2-R45.2: scheme://user:pass@ passwords are caught, except variables, placeholders and local or reserved hosts", () => {
  const url = (user: string, pass: string, host: string) => ["postgres", "://", user, ":", pass, "@", host, "/app"].join("");
  assert.deepEqual(rule("src/a.ts", `const u = "${url("app", "Zq8vR2kLm9", "db.prod.acme.in")}";`), ["url-password"]);
  assert.deepEqual(rule("infra/a.ts", `smtp: "${["smtps", "://", "mailer", ":", "hunter22", "@", "smtp.acme.in"].join("")}"`), ["url-password"]);
  for (const ok of [
    url("u", "p", "db.test"),
    url("postgres", "ci_only_postgres", "127.0.0.1:5432"),
    url("app", "secret", "localhost"),
    url("app", "${DB_PASSWORD}", "db.prod.acme.in"),
    url("app", "<password>", "db.prod.acme.in"),
    url("app", "***", "db.prod.acme.in"),
    url("app", "pw", "db.example.com"),
  ]) assert.deepEqual(rule("src/a.ts", `const u = "${ok}";`), [], ok);
  // In a staged diff too.
  assert.deepEqual(scanDiff(`+++ b/src/a.ts\n@@ -0,0 +1 @@\n+const u = "${url("app", "Zq8vR2kLm9", "db.prod.acme.in")}";`).map((x) => x.rule), ["url-password"]);
});
