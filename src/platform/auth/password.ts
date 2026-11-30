// Memory-hard password hashing with node:crypto scrypt (AC-R33.7). Stored form:
//   scrypt$N$r$p$<salt base64>$<hash base64>
// The parameters live in the string, so they can be raised later and old hashes still verify (then rehash on sign-in).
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

function derive(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const options: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: 128 * params.N * params.r + 128 * params.r * params.p + 1024 * 1024 };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, options, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string, params: ScryptParams = DEFAULT_PARAMS): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, params);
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

/** False for a wrong password and for a malformed stored hash. Compares in constant time. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const key = await derive(password, parsed.salt, parsed);
  return timingSafeEqual(key, parsed.key);
}

/** True when the stored hash uses weaker parameters than `params` and should be replaced after a good sign-in. */
export function needsRehash(stored: string, params: ScryptParams = DEFAULT_PARAMS): boolean {
  const parsed = parseHash(stored);
  return !parsed || parsed.N < params.N || parsed.r < params.r || parsed.p < params.p;
}
