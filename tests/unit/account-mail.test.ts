// Account mail (CR-02 task W2-A6; CR2-R18.1, CR2-R18.4, CR2-P1; decision D1): the sender choice per process, sendAccountMail
// through the configured port (the placeholder until one is configured), the checks every mail passes, the Simulator's one
// bound call, and the static rule that only src/platform/account-mail sends mail: no other file builds a sender, writes the
// outbox or imports a mail library, and the only caller of sendAccountMail is the Web process's reset wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { AccountMailNotSetUp, PLACEHOLDER_ACCOUNT_MAIL, sendAccountMail, type AccountMail, type AccountMailPort } from "../../src/platform/account-mail/contracts.ts";
import { accountMailPort, AccountMailInvalid, checkAccountMail, chooseAccountMailKind, configureAccountMail } from "../../src/platform/account-mail/sender.ts";
import { createSimulatorAccountMail } from "../../src/platform/account-mail/simulator.ts";

const MAIL: AccountMail = { kind: "password_reset", to: "asha@example.test", subject: "Reset your ActionPotential password", text: "Open the link." };

test("D1: the Simulator outside production or in sandbox mode, the placeholder otherwise; never per account", () => {
  assert.equal(chooseAccountMailKind({ nodeEnv: "development", sandboxMode: false }), "simulator");
  assert.equal(chooseAccountMailKind({ nodeEnv: "test", sandboxMode: false }), "simulator");
  assert.equal(chooseAccountMailKind({ nodeEnv: "production", sandboxMode: true }), "simulator");
  assert.equal(chooseAccountMailKind({ nodeEnv: "production", sandboxMode: false }), "placeholder");
  assert.equal(chooseAccountMailKind.length, 1, "it takes the process settings only");
});

test("sendAccountMail goes through the configured port; unconfigured it is the placeholder, which refuses", async () => {
  configureAccountMail(null);
  assert.equal(accountMailPort(), PLACEHOLDER_ACCOUNT_MAIL);
  await assert.rejects(sendAccountMail(MAIL), AccountMailNotSetUp);
  const got: AccountMail[] = [];
  const port: AccountMailPort = { kind: "simulator", send: async (m) => void got.push(m) };
  configureAccountMail(port);
  try {
    await sendAccountMail({ ...MAIL, extra: "dropped" } as AccountMail);
    assert.deepEqual(got, [MAIL], "the port gets the checked mail and nothing else");
    await assert.rejects(sendAccountMail({ ...MAIL, to: "Asha@Example.test" }), AccountMailInvalid);
    assert.equal(got.length, 1, "a refused mail never reaches the port");
  } finally {
    configureAccountMail(null);
  }
});

test("every mail is checked: known kind, one lower-case address, a one-line subject, bounded plain text", () => {
  assert.deepEqual(checkAccountMail(MAIL), MAIL);
  const bad: Partial<AccountMail>[] = [
    { kind: "newsletter" as AccountMail["kind"] },
    { to: "two@example.test,three@example.test" },
    { to: "a@b@example.test" },
    { to: "no-at.example.test" },
    { to: `${"a".repeat(250)}@example.test` },
    { subject: "" },
    { subject: "Reset\r\nBcc: someone@example.test" },
    { subject: "x".repeat(201) },
    { text: "" },
    { text: "x".repeat(4001) },
  ];
  for (const b of bad) assert.throws(() => checkAccountMail({ ...MAIL, ...b }), AccountMailInvalid, JSON.stringify(b).slice(0, 60));
});

test("CR2-R18.4: the Simulator writes one outbox row through account_mail_outbox_add with bound values", async () => {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const sim = createSimulatorAccountMail({ query: async (sql, params) => void calls.push({ sql, params }) });
  assert.equal(sim.kind, "simulator");
  await sim.send(MAIL);
  assert.deepEqual(calls, [{ sql: "SELECT account_mail_outbox_add($1::text, $2::text, $3::text, $4::text)", params: [MAIL.to, MAIL.kind, MAIL.subject, MAIL.text] }]);
});

// ---- CR2-P1: only src/platform/account-mail sends mail

const ROOTS = ["src", "app", "components", "mcp", "power", "scripts", "middleware.ts", "instrumentation.ts"];
function listFiles(path: string): string[] {
  try {
    if (!statSync(path).isDirectory()) return [path];
  } catch {
    return [];
  }
  return readdirSync(path).flatMap((n) => (n === "node_modules" ? [] : listFiles(`${path}/${n}`)));
}
const code = ROOTS.flatMap(listFiles).filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
const inMailer = (f: string) => f.startsWith("src/platform/account-mail/");

test("CR2-P1: no file outside src/platform/account-mail builds a sender, writes the outbox or imports a mail library", () => {
  assert.ok(code.length > 100 && code.includes("src/platform/auth/reset.ts"), "the scan sees the code base");
  const MAIL_LIBS = /from\s+["'](?:nodemailer|@aws-sdk\/client-sesv?2?|@sendgrid\/[\w-]+|mailgun[\w.-]*|postmark|resend|emailjs|smtp[\w-]*)["']|require\(["']nodemailer["']\)/;
  for (const f of code) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, MAIL_LIBS, `${f} imports a mail library`);
    assert.doesNotMatch(text, /\bsmtp:\/\/|\bconnect\(\s*(?:25|465|587)\b/i, `${f} talks SMTP`);
    if (inMailer(f)) continue;
    // The RLS check lists the outbox among the platform tables by name; it does not touch it.
    if (f.replace(/\\/g, "/").endsWith("scripts/check-migration-rls.ts")) continue;
    assert.doesNotMatch(text, /account_mail_outbox/, `${f} touches the outbox`);
    assert.doesNotMatch(text, /:\s*AccountMailPort\s*=|AccountMailPort\s*=>|implements\s+AccountMailPort/, `${f} builds a sender`);
  }
});

test("CR2-P1: the only caller of sendAccountMail is the Web process's reset wiring, and the only mail kind is the password reset", () => {
  // Code only: comments and the contract list's string name do not count.
  const codeOf = (f: string) => readFileSync(f, "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
  const uses = (f: string) => /(?<!["'])\bsendAccountMail\b(?!["'])/.test(codeOf(f));
  const callers = code.filter((f) => !inMailer(f) && uses(f));
  assert.deepEqual(callers, ["src/auth-server.ts"]);
  const wiring = codeOf("src/auth-server.ts");
  assert.match(wiring, /mail: await accountMailer\(\)/, "it is handed to the reset request only");
  assert.equal((wiring.match(/\bsendAccountMail\b/g) ?? []).length, 2, "imported once, used once");
  const contract = readFileSync("src/platform/account-mail/contracts.ts", "utf8");
  assert.match(contract, /ACCOUNT_MAIL_KINDS = \["password_reset"\] as const/);
  assert.match(readFileSync("db/migrations/0043_password_reset.sql", "utf8"), /kind text NOT NULL CHECK \(kind IN \('password_reset'\)\)/);
});
