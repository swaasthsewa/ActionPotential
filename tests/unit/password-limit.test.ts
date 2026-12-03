// Password hashing limit (CR-02 task W3-A7; CR2-R35.1, CR1-R50.3, CR-S09): scrypt runs at most 2 at a time, up to 16 wait in
// first-come order, and beyond that the caller gets PasswordHashBusy at once. Every caller answers that with a 503, Retry-After
// and fixed words: never a 500, never "wrong password". Pure: fake stores, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createHashLimiter,
  HASH_BUSY_MESSAGES,
  HASH_BUSY_RETRY_AFTER_SECONDS,
  hashPassword,
  PASSWORD_HASH_CONCURRENCY,
  PASSWORD_HASH_MAX_WAITING,
  PASSWORD_HASHING,
  PasswordHashBusy,
  verifyPassword,
  type HashLimiter,
} from "../../src/platform/auth/password.ts";
import { AuthRefusal, EmailTaken, signIn, type AuthStore, type NewAccount } from "../../src/platform/auth/signup.ts";
import { authHttpResponse, busyAnswer, handleSignIn, handleSignUp, PAGE_MESSAGES, type AuthResponse } from "../../src/platform/auth/handlers.ts";
import { handleResetUse, USE_ERRORS, type ResetStore } from "../../src/platform/auth/reset.ts";
import { createRateLimiter } from "../../src/platform/security/rate-limit.ts";

const CHEAP = { N: 1024, r: 8, p: 1 };
const WEAK = { N: 16, r: 8, p: 1 };
const NOW = new Date("2026-12-08T10:00:00Z");
const PW = ["a long", "enough", "pass phrase"].join(" ");
const IP = "198.51.100.7";

interface Gate {
  promise: Promise<string>;
  resolve: (v: string) => void;
  reject: (e: unknown) => void;
}
function gate(): Gate {
  let resolve!: (v: string) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise<void>((r) => setImmediate(r));

/** A limiter that refuses every task, as the process limiter does when 2 run and 16 wait. */
const FULL: HashLimiter = { running: PASSWORD_HASH_CONCURRENCY, waiting: PASSWORD_HASH_MAX_WAITING, run: () => Promise.reject(new PasswordHashBusy()) };

/** Lets `n` tasks through, then refuses: the busy answer for a later hash of the same request. */
function allowFirst(n: number): HashLimiter {
  const inner = createHashLimiter({ concurrency: 2, maxWaiting: 16 });
  let left = n;
  return {
    get running() {
      return inner.running;
    },
    get waiting() {
      return inner.waiting;
    },
    run: (task) => (left-- > 0 ? inner.run(task) : Promise.reject(new PasswordHashBusy())),
  };
}

// ---- the limiter

test("the process limiter allows 2 hashes at once and 16 waiting (CR2-R35.1)", () => {
  assert.equal(PASSWORD_HASH_CONCURRENCY, 2);
  assert.equal(PASSWORD_HASH_MAX_WAITING, 16);
  assert.equal(HASH_BUSY_RETRY_AFTER_SECONDS, 5);
  assert.equal(PASSWORD_HASHING.running, 0);
  assert.equal(PASSWORD_HASHING.waiting, 0);
});

test("never more than 2 tasks run at once, however many are started", async () => {
  const limiter = createHashLimiter({ concurrency: 2, maxWaiting: 16 });
  let running = 0;
  let most = 0;
  const gates: Gate[] = [];
  const runs = Array.from({ length: 12 }, () =>
    limiter.run(async () => {
      running++;
      most = Math.max(most, running);
      const g = gate();
      gates.push(g);
      try {
        return await g.promise;
      } finally {
        running--;
      }
    }),
  );
  await tick();
  assert.equal(gates.length, 2, "only 2 start");
  assert.equal(limiter.running, 2);
  assert.equal(limiter.waiting, 10);
  // Finish them one by one, oldest first; each finish lets exactly one more start.
  for (let done = 0; done < 12; done++) {
    gates[done].resolve(`r${done}`);
    await tick();
    assert.ok(running <= 2);
    assert.equal(gates.length, Math.min(12, done + 3));
  }
  assert.deepEqual(await Promise.all(runs), Array.from({ length: 12 }, (_, i) => `r${i}`));
  assert.equal(most, 2);
  assert.equal(limiter.running, 0);
  assert.equal(limiter.waiting, 0);
});

test("beyond the queue cap a caller is refused at once with PasswordHashBusy, and the task never runs", async () => {
  const limiter = createHashLimiter({ concurrency: 2, maxWaiting: 3 });
  const gates: Gate[] = [];
  const task = () => {
    const g = gate();
    gates.push(g);
    return g.promise;
  };
  const accepted = Array.from({ length: 5 }, () => limiter.run(task));
  let ran = false;
  const refused = await limiter.run(async () => {
    ran = true;
    return "never";
  }).then(
    () => null,
    (e: unknown) => e,
  );
  assert.ok(refused instanceof PasswordHashBusy);
  assert.equal(refused.retryAfterSeconds, HASH_BUSY_RETRY_AFTER_SECONDS);
  assert.equal(refused.name, "PasswordHashBusy");
  assert.equal(ran, false);
  assert.equal(limiter.running, 2);
  assert.equal(limiter.waiting, 3, "the refused caller took no place");
  // Once one finishes and a waiter starts, there is room for one more again.
  gates[0].resolve("a");
  await tick();
  assert.equal(limiter.waiting, 2);
  const late = limiter.run(task);
  assert.equal(limiter.waiting, 3);
  // Let every remaining task finish, in order, as each one starts.
  for (let i = 1; i < 6; i++) {
    await tick();
    gates[i].resolve("b");
  }
  await Promise.all([...accepted, late]);
  assert.equal(gates.length, 6);
  assert.equal(limiter.running, 0);
});

test("a queue cap of 0 refuses whenever both slots are taken", async () => {
  const limiter = createHashLimiter({ concurrency: 2, maxWaiting: 0 });
  const g = gate();
  const a = limiter.run(() => g.promise);
  const b = limiter.run(() => g.promise);
  await assert.rejects(limiter.run(() => g.promise), PasswordHashBusy);
  g.resolve("x");
  assert.deepEqual(await Promise.all([a, b]), ["x", "x"]);
  assert.equal(await limiter.run(async () => "free again"), "free again");
});

test("waiting tasks start in the order they arrived (FIFO), and a new caller cannot jump the queue", async () => {
  const limiter = createHashLimiter({ concurrency: 2, maxWaiting: 16 });
  const started: number[] = [];
  const gates = new Map<number, Gate>();
  const job = (i: number) => () => {
    started.push(i);
    const g = gate();
    gates.set(i, g);
    return g.promise;
  };
  const runs = [0, 1, 2, 3, 4, 5].map((i) => limiter.run(job(i)));
  await tick();
  assert.deepEqual(started, [0, 1]);
  // Finish task 1 first: the oldest waiter (2) starts, then a caller arriving now (6) waits behind 3, 4 and 5.
  gates.get(1)?.resolve("1");
  runs.push(limiter.run(job(6)));
  await tick();
  assert.deepEqual(started, [0, 1, 2]);
  for (const i of [0, 2, 3, 4, 5, 6]) {
    gates.get(i)?.resolve(String(i));
    await tick();
  }
  await Promise.all(runs);
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6]);
});

test("a task that fails or throws still frees its slot, and its error reaches its own caller", async () => {
  const limiter = createHashLimiter({ concurrency: 2, maxWaiting: 16 });
  const boom = new Error("scrypt failed");
  const rejected = limiter.run(() => Promise.reject(boom));
  const thrown = limiter.run((): Promise<string> => {
    throw new TypeError("thrown before a promise");
  });
  const waiting = limiter.run(async () => "after the failures");
  await assert.rejects(rejected, (e) => e === boom);
  await assert.rejects(thrown, TypeError);
  assert.equal(await waiting, "after the failures");
  assert.equal(limiter.running, 0);
  assert.equal(limiter.waiting, 0);
  // Many failures in a row never leak a slot.
  const many = await Promise.allSettled(Array.from({ length: 20 }, () => limiter.run(() => Promise.reject(boom))));
  assert.equal(many.filter((m) => m.status === "rejected" && m.reason === boom).length, 18);
  assert.equal(many.filter((m) => m.status === "rejected" && m.reason instanceof PasswordHashBusy).length, 2, "2 over the cap");
  assert.equal(limiter.running, 0);
  assert.equal(await limiter.run(async () => "ok"), "ok");
});

test("the limiter refuses nonsense limits", () => {
  assert.throws(() => createHashLimiter({ concurrency: 0, maxWaiting: 1 }), RangeError);
  assert.throws(() => createHashLimiter({ concurrency: 1.5, maxWaiting: 1 }), RangeError);
  assert.throws(() => createHashLimiter({ concurrency: 2, maxWaiting: -1 }), RangeError);
});

// ---- real scrypt through the limiter

test("real hashes go through the process limiter: 2 run, 16 wait, the 19th is refused, all slots come back", async () => {
  const earlier = await hashPassword(PW, CHEAP);
  const runs = Array.from({ length: PASSWORD_HASH_CONCURRENCY + PASSWORD_HASH_MAX_WAITING }, () => hashPassword(PW, CHEAP));
  assert.equal(PASSWORD_HASHING.running, 2);
  assert.equal(PASSWORD_HASHING.waiting, 16);
  await assert.rejects(hashPassword(PW, CHEAP), PasswordHashBusy);
  await assert.rejects(verifyPassword(PW, earlier), PasswordHashBusy, "verify is refused too while full");
  const hashes = await Promise.all(runs);
  assert.equal(new Set(hashes).size, hashes.length);
  assert.equal(PASSWORD_HASHING.running, 0);
  assert.equal(PASSWORD_HASHING.waiting, 0);
  assert.equal(await verifyPassword(PW, hashes[0]), true);
});

test("verifyPassword rejects with PasswordHashBusy when full, never false; a malformed hash still answers false without queueing", async () => {
  const stored = await hashPassword(PW, CHEAP);
  await assert.rejects(verifyPassword(PW, stored, FULL), PasswordHashBusy);
  await assert.rejects(verifyPassword("a wrong pass phrase", stored, FULL), PasswordHashBusy);
  assert.equal(await verifyPassword(PW, "plain", FULL), false);
  await assert.rejects(hashPassword(PW, CHEAP, FULL), PasswordHashBusy);
});

test("concurrent real hashes through a counting limiter never run more than 2 scrypt calls at once", async () => {
  const inner = createHashLimiter({ concurrency: 2, maxWaiting: 16 });
  let live = 0;
  let most = 0;
  const counting: HashLimiter = {
    get running() {
      return inner.running;
    },
    get waiting() {
      return inner.waiting;
    },
    run: (task) =>
      inner.run(async () => {
        live++;
        most = Math.max(most, live);
        try {
          return await task();
        } finally {
          live--;
        }
      }),
  };
  const hashes = await Promise.all(Array.from({ length: 10 }, () => hashPassword(PW, CHEAP, counting)));
  assert.equal(most, 2);
  assert.equal(hashes.length, 10);
});

// ---- callers: sign-in and sign-up

function fakeAuth() {
  const users: { id: string; email: string; hash: string }[] = [];
  const calls: string[] = [];
  const store: AuthStore = {
    async createAccount(a: NewAccount) {
      calls.push("createAccount");
      if (users.some((u) => u.email === a.email)) throw new EmailTaken();
      users.push({ id: `u${users.length + 1}`, email: a.email, hash: a.passwordHash });
      return { userId: `u${users.length}`, workspaceId: "w1", memberId: "m1" };
    },
    async findCredentials(email) {
      const u = users.find((x) => x.email === email);
      return u ? { userId: u.id, workspaceId: "w1", passwordHash: u.hash } : null;
    },
    async createSession() {
      calls.push("createSession");
    },
    async updatePasswordHash(userId, hash) {
      calls.push("updatePasswordHash");
      const u = users.find((x) => x.id === userId);
      if (u) u.hash = hash;
    },
    async resolveSession() {
      return null;
    },
    async deleteSession() {},
    async purgeExpiredSessions() {
      return 0;
    },
  };
  return { store, users, calls };
}

const handlerDeps = (store: AuthStore, hashLimiter: HashLimiter, logs: string[] = []) => ({
  store,
  now: () => NOW,
  params: CHEAP,
  hashLimiter,
  limiter: createRateLimiter(100, 60_000, () => NOW.getTime()),
  emailLimiter: createRateLimiter(100, 60_000, () => NOW.getTime()),
  log: (message: string, fields: Record<string, string>) => logs.push(`${message} ${JSON.stringify(fields)}`),
});

function assertBusy(r: AuthResponse, text: string) {
  assert.equal(r.status, 503);
  assert.equal(r.busy?.text, text);
  assert.equal(r.busy?.retryAfterSeconds, HASH_BUSY_RETRY_AFTER_SECONDS);
  assert.equal(r.setCookie, undefined, "no session cookie");
}

test("sign-in while hashing is full answers 503 with the busy words, for a known and an unknown email alike", async () => {
  const f = fakeAuth();
  f.users.push({ id: "u1", email: "asha@example.test", hash: await hashPassword(PW, CHEAP) });
  const logs: string[] = [];
  for (const email of ["asha@example.test", "nobody@example.test"]) {
    for (const password of [PW, "a wrong pass phrase"]) {
      const r = await handleSignIn(handlerDeps(f.store, FULL, logs), { form: { email, password }, ip: IP });
      assertBusy(r, HASH_BUSY_MESSAGES.signin);
      assert.ok(!r.location.includes("error=credentials"), "busy is never a wrong password");
      assert.ok(!r.location.includes("error=server"), "busy is never a server failure");
    }
  }
  assert.equal(f.calls.includes("createSession"), false);
  assert.ok(logs.every((l) => l.startsWith("auth: password hashing busy") && !l.includes("example.test")), "the log names no email");
  // The busy words never claim the password is wrong.
  assert.notEqual(HASH_BUSY_MESSAGES.signin, PAGE_MESSAGES.credentials);
});

test("signIn itself raises PasswordHashBusy, not AuthRefusal, so no caller can mistake it for a wrong password", async () => {
  const f = fakeAuth();
  f.users.push({ id: "u1", email: "asha@example.test", hash: await hashPassword(PW, CHEAP) });
  const e = await signIn({ store: f.store, now: () => NOW, params: CHEAP, hashLimiter: FULL }, { email: "asha@example.test", password: PW }).catch((x: unknown) => x);
  assert.ok(e instanceof PasswordHashBusy);
  assert.ok(!(e instanceof AuthRefusal));
});

test("a sign-in that needs a rehash still signs in when the rehash is refused as busy; the old hash stays", async () => {
  const f = fakeAuth();
  const old = await hashPassword(PW, WEAK);
  f.users.push({ id: "u1", email: "asha@example.test", hash: old });
  const r = await handleSignIn(handlerDeps(f.store, allowFirst(1)), { form: { email: "asha@example.test", password: PW }, ip: IP });
  assert.equal(r.status, 303);
  assert.equal(r.location, "/");
  assert.ok(r.setCookie);
  assert.equal(f.users[0].hash, old);
  assert.equal(f.calls.includes("updatePasswordHash"), false);
});

test("after a busy answer the next sign-in works (a refused decoy hash is not kept)", async () => {
  const f = fakeAuth();
  f.users.push({ id: "u1", email: "asha@example.test", hash: await hashPassword(PW, CHEAP) });
  assertBusy(await handleSignIn(handlerDeps(f.store, FULL), { form: { email: "nobody@example.test", password: PW }, ip: IP }), HASH_BUSY_MESSAGES.signin);
  const free = createHashLimiter({ concurrency: 2, maxWaiting: 16 });
  const unknown = await handleSignIn(handlerDeps(f.store, free), { form: { email: "nobody@example.test", password: PW }, ip: IP });
  assert.equal(unknown.location, "/signin?error=credentials");
  const known = await handleSignIn(handlerDeps(f.store, free), { form: { email: "asha@example.test", password: PW }, ip: IP });
  assert.equal(known.location, "/");
});

test("sign-up while hashing is full answers 503 with its own words and makes no account", async () => {
  const f = fakeAuth();
  const r = await handleSignUp(handlerDeps(f.store, FULL), { form: { email: "new@example.test", password: PW }, ip: IP }, { open: true });
  assertBusy(r, HASH_BUSY_MESSAGES.signup);
  assert.deepEqual(f.calls, []);
  // Bad input is still refused first, with its own words, without asking the limiter.
  const short = await handleSignUp(handlerDeps(f.store, FULL), { form: { email: "new@example.test", password: "short" }, ip: IP }, { open: true });
  assert.equal(short.location, "/signup?error=password_short");
});

// ---- callers: the reset link

function fakeReset(): { store: ResetStore; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    store: {
      async request() {
        return null;
      },
      async mailed() {},
      async status() {
        calls.push("status");
        return { status: "open", email: "asha@example.test" };
      },
      async use() {
        calls.push("use");
        return "done";
      },
      async issueForMember() {
        return "issued";
      },
    },
  };
}

test("using a reset link while hashing is full answers 503 with the reset words, and the link is not used", async () => {
  const f = fakeReset();
  const token = "B".repeat(43);
  const r = await handleResetUse(
    { store: f.store, limiter: createRateLimiter(100, 60_000, () => NOW.getTime()), params: CHEAP, hashLimiter: FULL },
    { form: { token, password: PW }, ip: IP },
  );
  assertBusy(r, HASH_BUSY_MESSAGES.reset);
  assert.equal(r.location, `/reset/${token}`);
  assert.deepEqual(f.calls, ["status"], "use() was never called");
  assert.notEqual(r.busy?.text, USE_ERRORS.server);
});

// ---- the HTTP answer

test("the busy answer is a plain-text 503 with Retry-After and no-store; a redirect stays a 303", async () => {
  const res = authHttpResponse(busyAnswer("/signin", "signin"));
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), String(HASH_BUSY_RETRY_AFTER_SECONDS));
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(res.headers.get("location"), null);
  assert.equal(await res.text(), HASH_BUSY_MESSAGES.signin);
  const redirect = authHttpResponse({ status: 303, location: "/signin?error=credentials" });
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.get("location"), "/signin?error=credentials");
  assert.equal(redirect.headers.get("retry-after"), null);
});

test("every busy message is plain words: no exclamation mark, no claim about the password, and a next step", () => {
  for (const [action, text] of Object.entries(HASH_BUSY_MESSAGES)) {
    assert.ok(!text.includes("!"), action);
    assert.ok(!/not right|wrong|incorrect/i.test(text), `${action} never says the password is wrong`);
    assert.match(text, /busy/, action);
    assert.match(text, /try again/, action);
  }
});
