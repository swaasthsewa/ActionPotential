// Password reset handlers and views (CR-02 task W2-A6): CR2-R18.1 (the same answer for every address; the placeholder's
// "not set up" words for every request; rate limits per client address and per email), CR2-R18.2 (issued links, never for
// yourself, shown once in the fragment), CR2-R18.3 (hashed 256-bit tokens, the sign-up password rules, once, sign-out),
// CR2-R18.4 (the Simulator answer). Pure: fake stores, no database. The SQL side is tests/unit/password-reset-pg.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "../../src/platform/security/rate-limit.ts";
import { hashToken } from "../../src/platform/security/tokens.ts";
import { messageForCode, noticeForCode } from "../../src/platform/auth/handlers.ts";
import { REFUSAL_MESSAGES } from "../../src/platform/auth/signup.ts";
import {
  handleIssueMemberReset,
  handleResetRequest,
  handleResetUse,
  issueOwnerResetLink,
  LINK_STATES,
  newResetToken,
  passwordResetMail,
  REQUEST_DONE,
  REQUEST_ERRORS,
  requestDoneText,
  requestErrorText,
  resetLinkView,
  resetTokenFromHash,
  USE_ERRORS,
  type ResetRequestDeps,
  type ResetStatus,
  type ResetStore,
  type UseStatus,
} from "../../src/platform/auth/reset.ts";
import { resetLink, RESET_TOKEN_SHAPE } from "../../src/platform/auth/reset-link.ts";
import type { AccountMail } from "../../src/platform/account-mail/contracts.ts";

const CHEAP = { N: 1024, r: 8, p: 1 };
const PW = ["a long", "enough", "pass phrase"].join(" ");
const KNOWN = "asha@example.test";
const TOKEN = "A".repeat(43);
const fixedToken = () => ({ token: TOKEN, hash: hashToken(TOKEN) });

interface Fake {
  store: ResetStore;
  calls: string[];
  mailed: [string, string, boolean][];
  status: ResetStatus;
  use: UseStatus;
  fail: boolean;
}

function fakeStore(): Fake {
  const f: Fake = {
    calls: [],
    mailed: [],
    status: "open",
    use: "done",
    fail: false,
    store: {
      async request(email, hash) {
        f.calls.push(`request:${email}:${hash.length}`);
        if (f.fail) throw new Error("db down for asha@example.test");
        return email === KNOWN ? { resetId: "r1", to: KNOWN } : null;
      },
      async mailed(id, sender, sent) {
        f.mailed.push([id, sender, sent]);
      },
      async status() {
        f.calls.push("status");
        if (f.fail) throw new Error("db down");
        return { status: f.status, email: f.status === "open" ? KNOWN : null };
      },
      async use(_hash, passwordHash) {
        f.calls.push(`use:${passwordHash.slice(0, 7)}`);
        return f.use;
      },
      async issueForMember(_session, memberId) {
        f.calls.push(`issue:${memberId}`);
        if (f.fail) throw new Error("db down");
        return "issued";
      },
    },
  };
  return f;
}

function requestDeps(f: Fake, kind: "placeholder" | "simulator" | "live", over: Partial<ResetRequestDeps> = {}) {
  const sent: AccountMail[] = [];
  const tasks: Promise<void>[] = [];
  const logs: string[] = [];
  const deps: ResetRequestDeps = {
    store: f.store,
    mail: { kind, send: async (m) => void sent.push(m) },
    limiter: createRateLimiter(100, 60_000, () => 0),
    emailLimiter: createRateLimiter(100, 60_000, () => 0),
    baseUrl: "https://app.example.test/",
    defer: (t) => void tasks.push(t),
    newToken: fixedToken,
    log: (m, fields) => logs.push(`${m} ${JSON.stringify(fields)}`),
    ...over,
  };
  return { deps, sent, tasks, logs };
}

test("CR2-R18.1: with the placeholder sender every request gets the not-set-up words and nothing is looked up", async () => {
  const f = fakeStore();
  const { deps, sent, tasks } = requestDeps(f, "placeholder");
  const a = await handleResetRequest(deps, { form: { email: KNOWN }, ip: "198.51.100.1" });
  const b = await handleResetRequest(deps, { form: { email: "nobody@example.test" }, ip: "198.51.100.1" });
  assert.deepEqual(a, b);
  assert.deepEqual(a, { status: 303, location: "/reset/request?done=not_set_up" });
  assert.equal(requestDoneText("not_set_up"), "Email is not set up for this site yet. Ask your workspace owner for a reset link.");
  assert.deepEqual(f.calls, [], "no lookup, so the answer cannot depend on the address");
  assert.equal(sent.length + tasks.length, 0);
});

test("CR2-R18.1, CR2-R18.4: with a sender every request gets the same answer; only an account gets a mail, in the background, with the APP_BASE_URL link", async () => {
  for (const [kind, code] of [["simulator", "sent_simulated"], ["live", "sent"]] as const) {
    const f = fakeStore();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const sent: AccountMail[] = [];
    const { deps, tasks } = requestDeps(f, kind, { mail: { kind, send: (m) => (sent.push(m), gate) } });
    const a = await handleResetRequest(deps, { form: { email: " Asha@Example.TEST " }, ip: "198.51.100.1" });
    const b = await handleResetRequest(deps, { form: { email: "nobody@example.test" }, ip: "198.51.100.1" });
    assert.deepEqual(a, b, kind);
    assert.equal(a.location, `/reset/request?done=${code}`);
    assert.equal(a.setCookie, undefined);
    assert.deepEqual(f.calls, [`request:${KNOWN}:32`, "request:nobody@example.test:32"], "the store gets the 32-byte hash, never the token");
    assert.equal(tasks.length, 2, "every address gets the same background work: the lookup");
    assert.deepEqual(f.mailed, [], "the answers came while the mail was still on its way");
    release();
    await Promise.all(tasks);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, KNOWN);
    assert.ok(sent[0].text.includes(`https://app.example.test/reset/${TOKEN}`));
    assert.deepEqual(f.mailed, [["r1", kind, true]]);
  }
  assert.match(REQUEST_DONE.sent_simulated, /Simulated outbox/);
  assert.equal(REQUEST_DONE.sent, "If that address has an account, a reset link is on its way.");
});

test("a mail that fails is audited as failed and logged without the address; a store failure is logged, and the answer is unchanged", async () => {
  const f = fakeStore();
  const { deps, tasks, logs } = requestDeps(f, "live", { mail: { kind: "live", send: async () => Promise.reject(new Error("refused for asha@example.test")) } });
  assert.equal((await handleResetRequest(deps, { form: { email: KNOWN }, ip: "198.51.100.1" })).location, "/reset/request?done=sent");
  await Promise.all(tasks);
  assert.deepEqual(f.mailed, [["r1", "live", false]]);
  assert.ok(logs.every((l) => !l.includes("asha")), "no address in the log");
  f.fail = true;
  assert.equal((await handleResetRequest(deps, { form: { email: KNOWN }, ip: "198.51.100.1" })).location, "/reset/request?done=sent");
  await Promise.all(tasks);
  assert.ok(logs.some((l) => l.startsWith("reset: request failed")));
  assert.ok(logs.every((l) => !l.includes("asha")));
});

test("CR2-R18.1: refused without a client address, rate limited per address and per email, and a bad email is named", async () => {
  const f = fakeStore();
  const { deps } = requestDeps(f, "simulator", { limiter: createRateLimiter(2, 60_000, () => 0), emailLimiter: createRateLimiter(1, 60_000, () => 0) });
  assert.equal((await handleResetRequest(deps, { form: { email: KNOWN }, ip: null })).location, "/reset/request?error=no_address");
  assert.equal((await handleResetRequest(deps, { form: { email: "nope" }, ip: "198.51.100.2" })).location, "/reset/request?error=email");
  assert.equal((await handleResetRequest(deps, { form: { email: KNOWN }, ip: "198.51.100.2" })).location, "/reset/request?done=sent_simulated");
  assert.equal((await handleResetRequest(deps, { form: { email: KNOWN }, ip: "198.51.100.3" })).location, "/reset/request?error=rate_limited", "per email");
  assert.equal((await handleResetRequest(deps, { form: { email: "b@example.test" }, ip: "198.51.100.2" })).location, "/reset/request?error=rate_limited", "per address");
  assert.equal(f.calls.length, 1);
});

test("CR2-R18.3: the link sets a new password under the sign-up rules, signs the browser out and goes to sign-in", async () => {
  const f = fakeStore();
  const deps = { store: f.store, limiter: createRateLimiter(100, 60_000, () => 0), params: CHEAP };
  const r = await handleResetUse(deps, { form: { token: TOKEN, password: PW }, ip: "198.51.100.4" });
  assert.equal(r.location, "/signin?notice=password_reset");
  assert.match(r.setCookie ?? "", /^ap_session=; .*Max-Age=0/);
  assert.deepEqual(f.calls, ["status", "use:scrypt$"]);
  assert.equal(noticeForCode("password_reset"), "Your password was changed and this account was signed out on every device. Sign in with the new password.");

  const page = `/reset/${TOKEN}`;
  assert.equal((await handleResetUse(deps, { form: { token: TOKEN, password: "short" }, ip: "198.51.100.4" })).location, `${page}?error=password_short`);
  assert.equal((await handleResetUse(deps, { form: { token: TOKEN, password: "x".repeat(129) }, ip: "198.51.100.4" })).location, `${page}?error=password_long`);
  assert.equal(USE_ERRORS.password_short, REFUSAL_MESSAGES.password_short, "the existing password rules and words");
  assert.equal((await handleResetUse(deps, { form: { token: "short", password: PW }, ip: "198.51.100.4" })).location, "/reset/request?error=link");
  assert.equal((await handleResetUse(deps, { form: { token: TOKEN, password: PW }, ip: "" })).location, `${page}?error=no_address`);

  for (const s of ["used", "expired", "unknown"] as const) {
    const g = fakeStore();
    g.status = s;
    const out = await handleResetUse({ ...deps, store: g.store }, { form: { token: TOKEN, password: PW }, ip: "198.51.100.4" });
    assert.deepEqual(out, { status: 303, location: page }, s);
    assert.deepEqual(g.calls, ["status"], `${s}: no password is hashed for a dead link`);
  }
  const raced = fakeStore();
  raced.use = "used";
  assert.equal((await handleResetUse({ ...deps, store: raced.store }, { form: { token: TOKEN, password: PW }, ip: "198.51.100.4" })).setCookie, undefined, "a link used in between signs nobody out");
  const down = fakeStore();
  down.fail = true;
  assert.equal((await handleResetUse({ ...deps, store: down.store }, { form: { token: TOKEN, password: PW }, ip: "198.51.100.4" })).location, `${page}?error=server`);
  const limited = { ...deps, limiter: createRateLimiter(0, 60_000, () => 0) };
  assert.equal((await handleResetUse(limited, { form: { token: TOKEN, password: PW }, ip: "198.51.100.4" })).location, `${page}?error=rate_limited`);
});

test("CR2-R18.2: an owner's link for a member goes once into the fragment; staff, yourself and bad ids are refused", async () => {
  const f = fakeStore();
  const deps = { store: f.store, newToken: fixedToken };
  const me = "11111111-1111-4111-8111-111111111111";
  const them = "22222222-2222-4222-8222-222222222222";
  assert.equal(await handleIssueMemberReset(deps, { role: "owner", memberId: me }, "h", { memberId: them }), `/admin?tab=members&done=reset_link#reset=${TOKEN}`);
  assert.equal(await handleIssueMemberReset(deps, { role: "staff", memberId: me }, "h", { memberId: them }), "/admin");
  assert.equal(await handleIssueMemberReset(deps, { role: "owner", memberId: me }, "h", { memberId: me.toUpperCase() }), "/admin?tab=members&error=reset_self");
  assert.equal(await handleIssueMemberReset(deps, { role: "owner", memberId: me }, "h", { memberId: "x" }), "/admin?tab=members&error=bad_request");
  assert.deepEqual(f.calls, [`issue:${them}`]);
  const answers: [Awaited<ReturnType<ResetStore["issueForMember"]>>, string][] = [
    ["not_owner", "/admin"],
    ["not_found", "/admin?tab=members&error=not_found"],
    ["self", "/admin?tab=members&error=reset_self"],
  ];
  for (const [status, where] of answers) {
    const store = { issueForMember: async () => status };
    assert.equal(await handleIssueMemberReset({ store }, { role: "owner", memberId: me }, "h", { memberId: them }), where, status);
  }
  f.fail = true;
  assert.equal(await handleIssueMemberReset(deps, { role: "owner", memberId: me }, "h", { memberId: them }), "/admin?tab=members&error=unavailable");
});

test("CR2-R18.2: an Operator's link for an owner checks the form and maps each refusal to its own code", async () => {
  const op = "33333333-3333-4333-8333-333333333333";
  const ws = "44444444-4444-4444-8444-444444444444";
  const seen: string[] = [];
  const ok = { issueForOwner: async (w: string, e: string, h: Buffer) => (seen.push(`${w}:${e}:${h.length}`), { ok: true as const }) };
  assert.deepEqual(await issueOwnerResetLink(ok, op, { workspaceId: ws, email: " Owner@Example.TEST" }, fixedToken), { ok: true, token: TOKEN });
  assert.deepEqual(seen, [`${ws}:owner@example.test:32`]);
  assert.deepEqual(await issueOwnerResetLink(ok, op, { workspaceId: "x", email: KNOWN }), { ok: false, code: "bad_request" });
  assert.deepEqual(await issueOwnerResetLink(ok, op, { workspaceId: ws, email: "nope" }), { ok: false, code: "reset_email" });
  const map = { not_operator: "not_operator", no_workspace: "no_workspace", demo_copy: "reset_demo", not_owner: "reset_not_owner" } as const;
  for (const [reason, code] of Object.entries(map)) {
    const store = { issueForOwner: async () => ({ ok: false as const, reason: reason as keyof typeof map }) };
    assert.deepEqual(await issueOwnerResetLink(store, op, { workspaceId: ws, email: KNOWN }), { ok: false, code }, reason);
  }
});

test("CR2-R18.3: tokens are 256 random bits and only their SHA-256 is handed to a store; the fragment reader takes one token only", () => {
  const a = newResetToken();
  const b = newResetToken();
  assert.match(a.token, RESET_TOKEN_SHAPE);
  assert.notEqual(a.token, b.token);
  assert.deepEqual(a.hash, hashToken(a.token));
  assert.equal(a.hash.length, 32);
  assert.equal(resetTokenFromHash(`#reset=${a.token}`), a.token);
  for (const bad of ["", "#reset=", `#reset=${a.token}&x=1`, `#invite=${a.token}`, "#reset=short", null]) assert.equal(resetTokenFromHash(bad), null, String(bad));
  assert.equal(resetLink("https://app.example.test///", a.token), `https://app.example.test/reset/${a.token}`);
});

test("the reset pages show only fixed words for known codes, and the link page names why a link does not work", () => {
  assert.equal(requestDoneText("<script>"), null);
  assert.equal(requestErrorText("constructor"), null);
  assert.equal(requestErrorText("rate_limited"), REQUEST_ERRORS.rate_limited);
  assert.deepEqual(resetLinkView(TOKEN, { status: "open", email: KNOWN }, { error: "password_short" }), {
    state: "open",
    message: null,
    email: KNOWN,
    error: REFUSAL_MESSAGES.password_short,
    token: TOKEN,
  });
  assert.equal(resetLinkView(TOKEN, { status: "open", email: KNOWN }, { error: "nope" }).error, null);
  for (const s of ["used", "expired", "unknown"] as const) {
    const v = resetLinkView(TOKEN, { status: s, email: null }, {});
    assert.deepEqual([v.state, v.message, v.token, v.email], [s, LINK_STATES[s], null, null]);
  }
  assert.equal(resetLinkView("short", null, {}).state, "unknown");
  assert.equal(resetLinkView(TOKEN, "error", {}).state, "error");
  // The sign-in page's error lookup is unchanged.
  assert.equal(messageForCode("credentials"), REFUSAL_MESSAGES.credentials);
});

test("the reset mail is plain, says how long and how often the link works, and has the link as its only secret", () => {
  const m = passwordResetMail(KNOWN, `https://app.example.test/reset/${TOKEN}`);
  assert.equal(m.kind, "password_reset");
  assert.equal(m.to, KNOWN);
  assert.equal(m.subject, "Reset your ActionPotential password");
  assert.match(m.text, /within 30 minutes/);
  assert.match(m.text, /works once/);
  assert.ok(!/!/.test(m.subject + m.text), "no exclamation marks");
  for (const words of [...Object.values(REQUEST_DONE), ...Object.values(REQUEST_ERRORS), ...Object.values(LINK_STATES), ...Object.values(USE_ERRORS)]) {
    assert.ok(!words.includes("!"), words);
  }
});
