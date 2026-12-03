// CR1-R53.3, CR1-R53.5 (CR-01 task 56.2): `npm run ops:add-operator`, the pure parts. The command line (no password
// argument), the allow-list, a new operator with a sealed secret and an `operator_added` audit row without secrets, the
// refusal of an existing email unless a reset option is given, the reset path, the report printed once, and the
// password readers (piped first line, no-echo terminal keys). Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { hashPassword, verifyPassword } from "../../src/platform/auth/password.ts";
import { openSecret } from "../../src/ops/secret-box.ts";
import { base32Decode } from "../../src/ops/totp.ts";
import {
  addOperator,
  AddOperatorRefusal,
  addOperatorReport,
  firstLine,
  parseAddOperatorArgs,
  passwordKeys,
  type AddOperatorDeps,
  type AddOperatorQuery,
} from "../../src/ops/add-operator.ts";

const KEY = randomBytes(32);
// A fixed base32 TOTP key (the common authenticator example JBSWY3DPEHPK3PXP, twice), so the set-up URI can be compared exactly.
const KNOWN_B32 = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const PASSWORD = "operator passphrase one";

interface Call {
  tx: number;
  sql: string;
  params: unknown[];
}

/** A fake database: one operator row at most, keyed by email; records every statement and which transaction ran it. */
function fakeDb(existing: { id: string; email: string } | null) {
  const calls: Call[] = [];
  let tx = 0;
  const q = (n: number): AddOperatorQuery => async (sql, params = []) => {
    calls.push({ tx: n, sql, params });
    if (sql.startsWith("SELECT id FROM operators")) return existing && params[0] === existing.email ? [{ id: existing.id }] : [];
    if (sql.startsWith("INSERT INTO operators")) return [{ id: "0190a000-0000-7000-8000-0000000000ff" }];
    if (sql.startsWith("UPDATE ops_sessions")) return [{ id: "s1" }, { id: "s2" }];
    return [];
  };
  const deps = (over: Partial<AddOperatorDeps> = {}): AddOperatorDeps => ({
    allowedEmails: ["ops@example.com", "lead@example.com"],
    totpKey: KEY,
    hash: (p) => hashPassword(p, { N: 1024, r: 8, p: 1 }),
    newSecret: () => KNOWN_B32,
    transaction: async (fn) => fn(q(++tx)),
    ...over,
  });
  return { calls, deps };
}

const input = (over: Partial<Parameters<typeof addOperator>[1]> = {}) => ({ email: "Ops@Example.com", resetPassword: false, resetTotp: false, readPassword: async () => PASSWORD, ...over });

test("the command line: one email, an optional database URL, the two reset options, and never a password", () => {
  assert.deepEqual(parseAddOperatorArgs(["--", "ops@example.com"]), { ok: true, args: { email: "ops@example.com", databaseUrl: null, resetPassword: false, resetTotp: false } });
  assert.deepEqual(parseAddOperatorArgs(["ops@example.com", "postgres://admin@db.test:5432/ap", "--reset-totp"]), {
    ok: true,
    args: { email: "ops@example.com", databaseUrl: "postgres://admin@db.test:5432/ap", resetPassword: false, resetTotp: true },
  });
  for (const bad of [[], ["a@example.com", "b@example.com"], ["a@example.com", "--force"], ["a@example.com", "postgres://x", "postgresql://y"]]) {
    const r = parseAddOperatorArgs(bad);
    assert.equal(r.ok, false, bad.join(" "));
    assert.ok(!r.ok && r.message.length > 0);
  }
  for (const pw of ["--password=hunter22hunter", "--password", "-p"]) {
    const r = parseAddOperatorArgs(["ops@example.com", pw]);
    assert.ok(!r.ok && /never taken from the command line/.test(r.message), pw);
    assert.ok(!r.ok && !r.message.includes("hunter22"), "the refused value is not echoed");
  }
});

test("a new operator: scrypt hash, sealed secret bound to the email, and one operator_added audit row without secrets", async () => {
  const db = fakeDb(null);
  const r = await addOperator(db.deps(), input());
  assert.equal(r.kind, "added");
  assert.equal(r.email, "ops@example.com");
  assert.equal(r.operatorId, "0190a000-0000-7000-8000-0000000000ff");
  assert.deepEqual(r.setup, { uri: `otpauth://totp/ActionPotential%20ops:ops%40example.com?secret=${KNOWN_B32}&issuer=ActionPotential%20ops&algorithm=SHA1&digits=6&period=30`, secret: KNOWN_B32 });
  const write = db.calls.filter((c) => c.tx === 2);
  assert.deepEqual(write.map((c) => c.sql.split(" (")[0]), ["SET LOCAL ROLE ap_ops", "SELECT id FROM operators WHERE email = $1 FOR UPDATE", "INSERT INTO operators", "INSERT INTO ops_audit"]);
  assert.ok(db.calls.filter((c) => c.tx === 1).every((c) => !c.sql.startsWith("INSERT")), "the first transaction only reads");
  const [email, hash, box] = write[2]?.params as [string, string, string];
  assert.equal(email, "ops@example.com");
  assert.ok(await verifyPassword(PASSWORD, hash));
  assert.equal(openSecret(KEY, box, "ops@example.com"), KNOWN_B32);
  assert.throws(() => openSecret(KEY, box, "lead@example.com"), "the box opens only for this email");
  const audit = write[3];
  assert.ok(audit);
  assert.match(audit.sql, /'operator_added', 'operator'/);
  assert.deepEqual(audit.params.slice(0, 2), [r.operatorId, r.operatorId]);
  assert.deepEqual(JSON.parse(String(audit.params[2])), { password: "set", totp: "set" });
  const allParams = JSON.stringify(audit.params);
  for (const secretish of [KNOWN_B32, PASSWORD, hash, box, "ops@example.com"]) assert.ok(!allParams.includes(secretish), "no secret, hash or email in the audit row");
});

test("refusals: not an email, not on OPS_ALLOWED_EMAILS, an existing email without a reset option, a reset of no one", async () => {
  const refused = async (dbRow: { id: string; email: string } | null, inp: ReturnType<typeof input>, code: string, deps?: Partial<AddOperatorDeps>) => {
    const db = fakeDb(dbRow);
    let asked = false;
    await assert.rejects(addOperator(db.deps(deps), { ...inp, readPassword: async () => ((asked = true), PASSWORD) }), (e: unknown) => e instanceof AddOperatorRefusal && e.code === code);
    assert.ok(!db.calls.some((c) => /^(INSERT|UPDATE)/.test(c.sql)), `${code}: nothing written`);
    assert.equal(asked, false, `${code}: the password is not asked for`);
  };
  await refused(null, input({ email: "ops" }), "email");
  await refused(null, input({ email: "someone@example.com" }), "not_listed");
  await refused({ id: "0190a000-0000-7000-8000-000000000001", email: "ops@example.com" }, input(), "exists");
  await refused(null, input({ resetTotp: true }), "missing");
  const short = fakeDb(null);
  await assert.rejects(addOperator(short.deps(), input({ readPassword: async () => "short" })), (e: unknown) => e instanceof AddOperatorRefusal && e.code === "password_short");
  await assert.rejects(addOperator(short.deps(), input({ readPassword: async () => "x".repeat(129) })), (e: unknown) => e instanceof AddOperatorRefusal && e.code === "password_long");
});

test("an operator added by another run while the password was typed is refused under the row lock", async () => {
  const db = fakeDb(null);
  let n = 0;
  const deps = db.deps({
    transaction: async (fn) =>
      fn(async (sql, params) => {
        n++;
        if (sql.endsWith("FOR UPDATE")) return [{ id: "0190a000-0000-7000-8000-000000000009" }];
        if (sql.startsWith("SELECT") || sql.startsWith("SET LOCAL ROLE")) return [];
        return assert.fail(`unexpected ${sql} ${String(params)}`);
      }),
  });
  await assert.rejects(addOperator(deps, input()), (e: unknown) => e instanceof AddOperatorRefusal && e.code === "exists");
  assert.ok(n > 0);
});

test("--reset-totp: a new sealed secret, the replay step cleared, open sessions revoked, one operator_reset row", async () => {
  const id = "0190a000-0000-7000-8000-000000000001";
  const db = fakeDb({ id, email: "ops@example.com" });
  let asked = false;
  const r = await addOperator(db.deps(), input({ resetTotp: true, readPassword: async () => ((asked = true), PASSWORD) }));
  assert.equal(asked, false, "a code reset does not ask for the password");
  assert.equal(r.kind, "reset");
  assert.equal(r.sessionsRevoked, 2);
  assert.equal(r.setup?.secret, KNOWN_B32);
  const sqls = db.calls.filter((c) => c.tx === 2).map((c) => c.sql);
  assert.ok(sqls.some((s) => s.startsWith("UPDATE operators SET totp_secret_box = $2, totp_last_step = NULL")));
  assert.ok(!sqls.some((s) => s.includes("password_hash")));
  const audit = db.calls.find((c) => c.sql.startsWith("INSERT INTO ops_audit"));
  assert.ok(audit && /'operator_reset'/.test(audit.sql));
  assert.deepEqual(JSON.parse(String(audit.params[2])), { password: "unchanged", totp: "reset", sessions_revoked: 2 });
  assert.equal(db.calls.filter((c) => c.sql.startsWith("INSERT INTO ops_audit")).length, 1);
});

test("--reset-password: a new hash only, no new secret and no set-up URI", async () => {
  const db = fakeDb({ id: "0190a000-0000-7000-8000-000000000001", email: "ops@example.com" });
  const r = await addOperator(db.deps(), input({ resetPassword: true }));
  assert.equal(r.setup, null);
  const sqls = db.calls.map((c) => c.sql);
  assert.ok(sqls.some((s) => s.startsWith("UPDATE operators SET password_hash")));
  assert.ok(!sqls.some((s) => s.includes("totp_secret_box")));
  assert.deepEqual(addOperatorReport(r), ["Operator reset: ops@example.com (2 open sessions closed)"]);
});

test("the report shows the set-up URI and the secret in groups, once", () => {
  const lines = addOperatorReport({ kind: "added", operatorId: "x", email: "ops@example.com", setup: { uri: "otpauth://totp/x", secret: KNOWN_B32 }, sessionsRevoked: 0 });
  assert.equal(lines[0], "Operator added: ops@example.com");
  assert.equal(lines.filter((l) => l.includes("otpauth://")).length, 1);
  const grouped = lines.find((l) => l.startsWith("Secret for typing in by hand: "))?.slice("Secret for typing in by hand: ".length);
  assert.equal(grouped, "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP");
  assert.deepEqual(base32Decode(grouped ?? ""), base32Decode(KNOWN_B32), "the grouped form decodes to the same key");
});

test("password readers: the first piped line, and raw terminal keys without echo", () => {
  assert.equal(firstLine("pass phrase\nrest"), "pass phrase");
  assert.equal(firstLine("pass phrase\r\n"), "pass phrase");
  assert.equal(firstLine("no newline"), "no newline");
  assert.equal(firstLine(""), "");
  assert.deepEqual(passwordKeys("", "abc"), { done: false, value: "abc" });
  assert.deepEqual(passwordKeys("abc", "\u007f\u007fz\r"), { done: true, value: "az" });
  assert.deepEqual(passwordKeys("ab", "\u0003"), { done: true, cancelled: true });
  assert.deepEqual(passwordKeys("", "\u0004"), { done: true, cancelled: true });
  assert.deepEqual(passwordKeys("a", "\u001b[A b\n"), { done: true, value: "a[A b" }, "escape is dropped, printable text kept");
});
