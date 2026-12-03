// Memory-hard password hashing with node:crypto scrypt (AC-R33.7). Stored form:
//   scrypt$N$r$p$<salt base64>$<hash base64>
// The parameters live in the string, so they can be raised later and old hashes still verify (then rehash on sign-in).
// Every hash runs through PASSWORD_HASHING, at most 2 at a time with a capped queue (CR2-R35.1; see "The hashing limit").
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

export interface ScryptParams {
  /** CPU and memory cost, a power of two. Memory used is about 128 * N * r bytes. */
  N: number;
  r: number;
  p: number;
}

/** 2^16 * 128 * 8 = 64 MiB per hash, p = 2: the OWASP minimum scrypt setting of N=2^16, r=8, p=2. */
export const DEFAULT_PARAMS: Readonly<ScryptParams> = Object.freeze({ N: 65536, r: 8, p: 2 });
export const KEY_LENGTH = 32;
export const SALT_LENGTH = 16;
/** A stored hash may not ask for more than this much work, so a tampered row cannot exhaust memory. */
const MAX_N = 2 ** 18;
const MAX_R = 16;
const MAX_P = 4;

export const PASSWORD_MIN_LENGTH = 10;
/** Upper bound on input, so a huge body is not fed to scrypt. */
export const PASSWORD_MAX_LENGTH = 128;

// ─── The hashing limit (CR-02 task W3-A7; CR2-R35.1, CR1-R50.3) ───
// Each hash takes 64 MiB and one of libuv's 4 threads for a few hundred milliseconds. Without a limit, a burst of sign-ins
// queues inside libuv with no bound, holds memory for every hash in flight and stalls file and DNS work behind it. So every
// scrypt call of this process goes through one limiter: at most PASSWORD_HASH_CONCURRENCY hashes run at once, up to
// PASSWORD_HASH_MAX_WAITING wait in first-come order, and anything beyond that is refused at once with PasswordHashBusy.
// The worst wait is then about (PASSWORD_HASH_MAX_WAITING / PASSWORD_HASH_CONCURRENCY + 1) hash times, and callers answer
// 503 with Retry-After and fixed words (HASH_BUSY_MESSAGES), never a 500 and never "wrong password".

export const PASSWORD_HASH_CONCURRENCY = 2;
export const PASSWORD_HASH_MAX_WAITING = 16;
/** Seconds a caller tells the browser to wait (Retry-After) when hashing is busy. */
export const HASH_BUSY_RETRY_AFTER_SECONDS = 5;

/** Raised instead of hashing when PASSWORD_HASH_CONCURRENCY hashes run and PASSWORD_HASH_MAX_WAITING already wait. */
export class PasswordHashBusy extends Error {
  readonly retryAfterSeconds = HASH_BUSY_RETRY_AFTER_SECONDS;
  constructor() {
    super("password hashing is busy");
    this.name = "PasswordHashBusy";
  }
}

/** Where a busy answer was given; each has its own fixed words. */
export type HashBusyAction = "signin" | "signup" | "reset" | "invite" | "ops_signin";

/** The fixed words of every busy answer. They say nothing about the account and never call the password wrong. */
export const HASH_BUSY_MESSAGES: Readonly<Record<HashBusyAction, string>> = {
  signin: "Sign-in is busy right now, so your password was not checked. Wait a few seconds, then go back and try again.",
  signup: "Sign-up is busy right now, so no account was made. Wait a few seconds, then go back and try again.",
  reset: "The site is busy right now, so your password was not changed and your reset link was not used. Wait a few seconds, then go back and try again.",
  invite: "The site is busy right now, so you have not joined yet and your invite link was not used. Wait a few seconds, then go back and try again.",
  ops_signin: "Sign-in is busy right now, so your password and code were not checked. Wait a few seconds, then go back and try again with a new code.",
};

export interface HashLimiter {
  /** Runs `task` when a slot is free, in first-come order; rejects with PasswordHashBusy when the queue is full. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Tasks running now. */
  readonly running: number;
  /** Tasks waiting for a slot. */
  readonly waiting: number;
}

export function createHashLimiter(limits: { concurrency: number; maxWaiting: number }): HashLimiter {
  const { concurrency, maxWaiting } = limits;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError("concurrency must be a whole number of at least 1");
  if (!Number.isInteger(maxWaiting) || maxWaiting < 0) throw new RangeError("maxWaiting must be a whole number of at least 0");
  let running = 0;
  const queue: (() => void)[] = [];
  // A finished task hands its slot straight to the oldest waiter, so `running` never drops while someone waits and a new
  // caller cannot take the slot first.
  const release = (): void => {
    const next = queue.shift();
    if (next) next();
    else running--;
  };
  const start = <T>(task: () => Promise<T>): Promise<T> => {
    let p: Promise<T>;
    try {
      p = task();
    } catch (e) {
      p = Promise.reject(e);
    }
    return p.finally(release);
  };
  return {
    get running() {
      return running;
    },
    get waiting() {
      return queue.length;
    },
    run<T>(task: () => Promise<T>): Promise<T> {
      if (running < concurrency) {
        running++;
        return start(task);
      }
      if (queue.length >= maxWaiting) return Promise.reject(new PasswordHashBusy());
      return new Promise<void>((resolve) => queue.push(resolve)).then(() => start(task));
    },
  };
}

// One limiter per process. It is kept on globalThis because Next.js can load this module once per route bundle, and two
// copies would each allow PASSWORD_HASH_CONCURRENCY hashes.
const LIMITER_KEY = Symbol.for("actionpotential.password-hashing");
const holder = globalThis as typeof globalThis & { [LIMITER_KEY]?: HashLimiter };
/** The process's hashing limiter: every hashPassword and verifyPassword uses it unless a test passes its own. */
export const PASSWORD_HASHING: HashLimiter = (holder[LIMITER_KEY] ??= createHashLimiter({
  concurrency: PASSWORD_HASH_CONCURRENCY,
  maxWaiting: PASSWORD_HASH_MAX_WAITING,
}));

function derive(password: string, salt: Buffer, params: ScryptParams, limiter: HashLimiter): Promise<Buffer> {
  const options: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: 128 * params.N * params.r + 128 * params.r * params.p + 1024 * 1024 };
  return limiter.run(
    () =>
      new Promise<Buffer>((resolve, reject) => {
        scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, options, (err, key) => (err ? reject(err) : resolve(key)));
      }),
  );
}

/** Rejects with PasswordHashBusy when the limiter is full. */
export async function hashPassword(password: string, params: ScryptParams = DEFAULT_PARAMS, limiter: HashLimiter = PASSWORD_HASHING): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, params, limiter);
  return ["scrypt", params.N, params.r, params.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export interface ParsedHash extends ScryptParams {
  salt: Buffer;
  key: Buffer;
}

/** Returns null for anything that is not a well-formed hash within the work limits. */
export function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (!Number.isInteger(N) || N < 2 || N > MAX_N || (N & (N - 1)) !== 0) return null;
  if (!Number.isInteger(r) || r < 1 || r > MAX_R) return null;
  if (!Number.isInteger(p) || p < 1 || p > MAX_P) return null;
  const salt = Buffer.from(parts[4], "base64");
  const key = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || key.length !== KEY_LENGTH) return null;
  return { N, r, p, salt, key };
}

/**
 * False for a wrong password and for a malformed stored hash. Compares in constant time. Rejects with PasswordHashBusy when
 * the limiter is full: busy is never reported as a wrong password.
 */
export async function verifyPassword(password: string, stored: string, limiter: HashLimiter = PASSWORD_HASHING): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const key = await derive(password, parsed.salt, parsed, limiter);
  return timingSafeEqual(key, parsed.key);
}

/** True when the stored hash uses weaker parameters than `params` and should be replaced after a good sign-in. */
export function needsRehash(stored: string, params: ScryptParams = DEFAULT_PARAMS): boolean {
  const parsed = parseHash(stored);
  return !parsed || parsed.N < params.N || parsed.r < params.r || parsed.p < params.p;
}
