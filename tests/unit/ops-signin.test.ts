// CR1-R53.1, CR1-R53.2 (CR-01 task 56.2): operator sign-in and sign-out decisions. The order of the checks (console on,
// address, rate limits, allow-list, password, TOTP with the replay guard), one message for every wrong email, password or
// code, distinct answers for rate limiting and the address, and both ap_ops cookies on success. CR2-R35.1 (CR-02 task
// W3-A7): busy password hashing answers 503 with fixed words, never "failed" or "server". Synthetic data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { HASH_BUSY_MESSAGES, HASH_BUSY_RETRY_AFTER_SECONDS, hashPassword, PasswordHashBusy, type HashLimiter, type ScryptParams } from "../../src/platform/auth/password.ts";
import { parseCidrList } from "../../src/ops/cidr.ts";
import { sealSecret } from "../../src/ops/secret-box.ts";
import { createOpsSignInLimiters, hashOpsToken, OPS_HARD_LIMIT_MS } from "../../src/ops/session-rules.ts";
import { generateSecret, stepAt, totpAt } from "../../src/ops/totp.ts";
import {
  handleOpsSignIn,
  handleOpsSignOut,
  OPS_ADDRESS_REFUSAL,
  OPS_ERROR_MESSAGES,
  OPS_NOTICE_MESSAGES,
  opsErrorMessage,
  opsNoticeMessage,
  opsZoneGate,
  type OpsSignInDeps,
} from "../../src/ops/signin.ts";
import type { OpenOpsSession, OpsOperator } from "../../src/ops/auth-store.ts";

const PARAMS: ScryptParams = { N: 1024, r: 8, p: 1 };
const KEY = randomBytes(32);
const EMAIL = "ops@example.com";
const PASSWORD = "operator passphrase one";
const T = Date.UTC(2026, 11, 1, 9, 0, 0);
const IP = "203.0.113.9";

interface Fixture {
  deps: OpsSignInDeps;
  secret: string;
  opened: OpenOpsSession[];
  finds: string[];
  logs: Record<string, string>[];
  operator: OpsOperator;
}

async function fixture(over: Partial<OpsSignInDeps> = {}, op: Partial<OpsOperator> = {}): Promise<Fixture> {
  const secret = generateSecret();
  const operator: OpsOperator = {
    id: "0190a000-0000-7000-8000-000000000001",
    email: EMAIL,
    passwordHash: await hashPassword(PASSWORD, PARAMS),
    totpSecretBox: sealSecret(KEY, secret, EMAIL),
    totpLastStep: null,
    disabled: false,
    ...op,
  };
  const opened: OpenOpsSession[] = [];
  const finds: string[] = [];
  const logs: Record<string, string>[] = [];
  const deps: OpsSignInDeps = {
    enabled: true,
    cidrs: [],
    allowedEmails: [EMAIL],
    limiters: createOpsSignInLimiters(() => T),
    store: {
      async findOperator(email) {
        finds.push(email);
        return email === operator.email ? operator : null;
      },
      async openSession(s) {
        if (operator.totpLastStep !== null && s.step <= operator.totpLastStep) return { ok: false, reason: "replayed" };
        operator.totpLastStep = s.step;
        opened.push(s);
        return { ok: true, sessionId: "0190a000-0000-7000-8000-0000000000aa" };
      },
    },
    totpKey: KEY,
    now: () => new Date(T),
    params: PARAMS,
    log: (_m, f) => logs.push(f),
    ...over,
  };
  return { deps, secret, opened, finds, logs, operator };
}

const form = (secret: string, over: Record<string, unknown> = {}) => ({ email: EMAIL, password: PASSWORD, code: totpAt(secret, T), ...over });

test("a right email, password and code opens a session: both ap_ops cookies and a redirect to /ops", async () => {
  const f = await fixture();
  const r = await handleOpsSignIn(f.deps, { form: form(f.secret, { email: "  OPS@Example.com " }), ip: IP });
  assert.equal(r.status, 303);
  assert.ok(r.status === 303);
  assert.equal(r.location, "/ops");
  assert.equal(r.setCookies.length, 2);
  const token = /^ap_ops=([A-Za-z0-9_-]{43});/.exec(r.setCookies[0] ?? "")?.[1];
  assert.ok(token);
  assert.match(r.setCookies[0] ?? "", /Path=\/ops; HttpOnly; Secure; SameSite=Strict/);
  assert.match(r.setCookies[1] ?? "", /Path=\/api\/ops; HttpOnly; Secure; SameSite=Strict/);
  assert.equal(f.opened.length, 1);
  const s = f.opened[0];
  assert.ok(s);
  assert.equal(s.tokenHash, hashOpsToken(token), "only the hash goes to the store");
  assert.equal(s.step, stepAt(T), "the matched step is stored with the session");
  assert.equal(s.expiresAt.getTime() - s.now.getTime(), OPS_HARD_LIMIT_MS);
  assert.deepEqual(f.finds, [EMAIL], "the email is looked up normalised");
});

test("a wrong code, a wrong password, an unknown email, an email off the list and a disabled operator get one message", async () => {
  const wrongCode = await fixture();
  const cases: [string, Fixture, Record<string, unknown>][] = [
    ["wrong code", wrongCode, { code: totpAt(wrongCode.secret, T + 5 * 60_000) }],
    ["malformed code", await fixture(), { code: "12a456" }],
    ["no code", await fixture(), { code: undefined }],
    ["wrong password", await fixture(), { password: "not the operator passphrase" }],
    ["unknown email", await fixture({ allowedEmails: [EMAIL, "other@example.com"] }), { email: "other@example.com" }],
    ["email off the list", await fixture({ allowedEmails: ["lead@example.com"] }), {}],
    ["not an email", await fixture(), { email: "ops" }],
    ["disabled operator", await fixture({}, { disabled: true }), {}],
  ];
  for (const [name, f, over] of cases) {
    const r = await handleOpsSignIn(f.deps, { form: form(f.secret, over), ip: IP });
    assert.deepEqual(r, { status: 303, location: "/ops/signin?error=failed", setCookies: [] }, name);
    assert.equal(f.opened.length, 0, name);
  }
  assert.equal(cases[5]?.[1].finds.length, 0, "an email off the list is never looked up");
  assert.equal(opsErrorMessage("failed"), OPS_ERROR_MESSAGES.failed);
  assert.doesNotMatch(OPS_ERROR_MESSAGES.failed, /exist|unknown|not an operator/i, "the message does not say which part was wrong");
});

test("a code is accepted once: the same code again is refused with the same message (replay guard)", async () => {
  const f = await fixture();
  const first = await handleOpsSignIn(f.deps, { form: form(f.secret), ip: IP });
  assert.equal(first.status, 303);
  assert.ok(first.status === 303 && first.location === "/ops");
  const again = await handleOpsSignIn(f.deps, { form: form(f.secret), ip: "203.0.113.10" });
  assert.deepEqual(again, { status: 303, location: "/ops/signin?error=failed", setCookies: [] });
  assert.equal(f.logs.at(-1)?.reason, "code_replayed");
  // A parallel sign-in that moved the step first: the store's compare-and-set refuses, and the answer is the same.
  const g = await fixture();
  g.deps.store.openSession = async () => ({ ok: false, reason: "replayed" });
  assert.deepEqual(await handleOpsSignIn(g.deps, { form: form(g.secret), ip: IP }), { status: 303, location: "/ops/signin?error=failed", setCookies: [] });
});

test("the console off answers 404 before anything else; an address off the list gets the plain refusal", async () => {
  const off = await fixture({ enabled: false });
  assert.deepEqual(await handleOpsSignIn(off.deps, { form: form(off.secret), ip: IP }), { status: 404 });
  const cidrs = parseCidrList("10.0.0.0/8, 2001:db8::/32");
  assert.ok(cidrs);
  const listed = await fixture({ cidrs });
  assert.deepEqual(await handleOpsSignIn(listed.deps, { form: form(listed.secret), ip: IP }), { status: 403, body: OPS_ADDRESS_REFUSAL });
  assert.deepEqual(await handleOpsSignIn(listed.deps, { form: form(listed.secret), ip: null }), { status: 403, body: OPS_ADDRESS_REFUSAL }, "no address with a list: refused");
  assert.equal(listed.finds.length, 0, "a refused address reads no operator");
  const ok = await handleOpsSignIn(listed.deps, { form: form(listed.secret), ip: "10.1.2.3" });
  assert.ok(ok.status === 303 && ok.location === "/ops");
  assert.equal(opsZoneGate({ enabled: true, cidrs }, "2001:db8::5"), null);
  assert.notEqual(OPS_ADDRESS_REFUSAL, OPS_ERROR_MESSAGES.failed);
});

test("without a list and without an address the request is not tried", async () => {
  const f = await fixture();
  assert.deepEqual(await handleOpsSignIn(f.deps, { form: form(f.secret), ip: null }), { status: 303, location: "/ops/signin?error=no_address", setCookies: [] });
  assert.equal(f.finds.length, 0);
});

test("sign-in is limited per address and per email, with its own message, before the password is checked", async () => {
  const f = await fixture();
  for (let i = 0; i < 5; i++) await handleOpsSignIn(f.deps, { form: form(f.secret, { password: "wrong passphrase" }), ip: `198.51.100.${i + 1}` });
  // The sixth try for this email from yet another address is refused, even with the right password and code.
  const r = await handleOpsSignIn(f.deps, { form: form(f.secret), ip: "198.51.100.50" });
  assert.deepEqual(r, { status: 303, location: "/ops/signin?error=rate_limited", setCookies: [] });
  assert.equal(f.finds.length, 5, "the limited try reads no operator");
  const g = await fixture();
  for (let i = 0; i < 10; i++) await handleOpsSignIn(g.deps, { form: form(g.secret, { email: `x${i}@example.com` }), ip: IP });
  assert.deepEqual(await handleOpsSignIn(g.deps, { form: form(g.secret), ip: IP }), { status: 303, location: "/ops/signin?error=rate_limited", setCookies: [] });
  assert.notEqual(OPS_ERROR_MESSAGES.rate_limited, OPS_ERROR_MESSAGES.failed);
});

test("a store failure is a server error with the error name only in the log", async () => {
  const f = await fixture();
  f.deps.store.findOperator = async () => {
    throw new Error(`connection to postgres://ops@db failed for ${EMAIL}`);
  };
  assert.deepEqual(await handleOpsSignIn(f.deps, { form: form(f.secret), ip: IP }), { status: 303, location: "/ops/signin?error=server", setCookies: [] });
  assert.deepEqual(f.logs.at(-1), { error: "Error" });
  for (const fields of f.logs) assert.ok(!JSON.stringify(fields).includes(EMAIL), "no email in the log");
});

test("a box sealed for another email does not open: a server fault, not a sign-in", async () => {
  const f = await fixture({}, {});
  f.operator.totpSecretBox = sealSecret(KEY, f.secret, "lead@example.com");
  const r = await handleOpsSignIn(f.deps, { form: form(f.secret), ip: IP });
  assert.deepEqual(r, { status: 303, location: "/ops/signin?error=server", setCookies: [] });
  assert.equal(f.opened.length, 0);
});

test("sign-out revokes the session behind the cookie, clears both cookies and shows the signed-out notice", async () => {
  const revoked: string[] = [];
  const token = "A".repeat(43);
  const deps = { enabled: true, cidrs: [], store: { signOut: async (h: string) => (revoked.push(h), true) }, now: () => new Date(T) };
  const r = await handleOpsSignOut(deps, { cookieHeader: `ap_session=${"B".repeat(43)}; ap_ops=${token}`, ip: IP });
  assert.ok(r.status === 303);
  assert.equal(r.location, "/ops/signin?notice=signed_out");
  assert.equal(r.setCookies.length, 2);
  for (const c of r.setCookies) assert.match(c, /^ap_ops=; Path=\/(api\/)?ops; .*Max-Age=0/);
  assert.deepEqual(revoked, [hashOpsToken(token)]);
  const none = await handleOpsSignOut(deps, { cookieHeader: null, ip: IP });
  assert.ok(none.status === 303 && none.location === "/ops/signin?notice=signed_out");
  assert.equal(revoked.length, 1, "no cookie, nothing to revoke");
  assert.deepEqual(await handleOpsSignOut({ ...deps, enabled: false }, { cookieHeader: null, ip: IP }), { status: 404 });
  const failing = { ...deps, store: { signOut: async () => Promise.reject(new Error("down")) } };
  assert.deepEqual(await handleOpsSignOut(failing, { cookieHeader: `ap_ops=${token}`, ip: IP }), { status: 303, location: "/ops/signin?error=server", setCookies: [] }, "the cookies stay, so sign-out can be tried again");
  assert.equal(opsNoticeMessage("signed_out"), OPS_NOTICE_MESSAGES.signed_out);
});

test("only known ?error= and ?notice= codes become text", () => {
  for (const code of Object.keys(OPS_ERROR_MESSAGES)) assert.ok(opsErrorMessage(code));
  for (const code of ["", "toString", "__proto__", "<script>", "credentials"]) assert.equal(opsErrorMessage(code), null, code);
  assert.equal(opsNoticeMessage("constructor"), null);
  assert.equal(opsErrorMessage(null), null);
  for (const text of [...Object.values(OPS_ERROR_MESSAGES), ...Object.values(OPS_NOTICE_MESSAGES), OPS_ADDRESS_REFUSAL]) assert.doesNotMatch(text, /!/);
});

test("while password hashing is full, every email gets the 503 busy words, the code is not spent and no session opens (CR2-R35.1)", async () => {
  const full: HashLimiter = { running: 2, waiting: 16, run: () => Promise.reject(new PasswordHashBusy()) };
  const f = await fixture({ hashLimiter: full });
  for (const over of [{}, { email: "stranger@example.com" }, { password: "a wrong passphrase" }]) {
    const r = await handleOpsSignIn(f.deps, { form: form(f.secret, over), ip: IP });
    assert.deepEqual(r, { status: 503, body: HASH_BUSY_MESSAGES.ops_signin, retryAfterSeconds: HASH_BUSY_RETRY_AFTER_SECONDS });
  }
  assert.equal(f.opened.length, 0);
  assert.equal(f.operator.totpLastStep, null, "the code can still be used");
  assert.ok(f.logs.every((l) => l.reason === "hashing_busy"));
  assert.notEqual(HASH_BUSY_MESSAGES.ops_signin, OPS_ERROR_MESSAGES.failed);
  // Once hashing is free, the same code signs in.
  const free = await handleOpsSignIn({ ...f.deps, hashLimiter: undefined }, { form: form(f.secret), ip: IP });
  assert.equal(free.status, 303);
});
