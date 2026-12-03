// Operator TOTP (CR1-R53.1, CR1-R53.3): RFC 6238 time-based one-time codes over RFC 4226 HOTP, HMAC-SHA1, 6 digits,
// 30-second steps, one step of drift either side. Node `crypto` only. The caller stores the last accepted step per operator
// and passes it back in, so a code is accepted at most once (replay guard).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_DIGITS = 6;
export const TOTP_STEP_SECONDS = 30;
/** Steps accepted either side of the current one. */
export const TOTP_DRIFT_STEPS = 1;
/** RFC 4226 section 4 asks for at least 128 bits and recommends 160; 20 bytes is also what authenticator apps expect. */
export const TOTP_SECRET_BYTES = 20;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32, upper case, without `=` padding (the form authenticator apps and otpauth URIs use). */
export function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/**
 * RFC 4648 base32 to bytes. Case-insensitive; spaces, hyphens and trailing `=` padding are ignored, because people copy
 * secrets in groups. Returns null for any other character, for a length no encoder produces (1, 3 or 6 characters in the
 * last group), or when the unused trailing bits are not zero (a non-canonical encoding).
 */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if ([1, 3, 6].includes(clean.length % 8)) return null;
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = BASE32_ALPHABET.indexOf(ch);
    if (v < 0) return null;
    buffer = (buffer << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
    buffer &= (1 << bits) - 1;
  }
  if (buffer !== 0) return null;
  return Buffer.from(out);
}

/** A new operator secret: 20 random bytes, base32 encoded (32 characters). */
export function generateSecret(): string {
  return base32Encode(randomBytes(TOTP_SECRET_BYTES));
}

/**
 * The `otpauth://totp/` set-up URI (Key URI format) shown once by `ops:add-operator`. The label is `issuer:email` with each
 * part URI-encoded; the issuer is repeated as a parameter. A colon in either part would make the label ambiguous, so it is
 * refused, as is an empty part or a secret that is not base32.
 */
export function otpauthUri(issuer: string, email: string, secret: string): string {
  const iss = issuer.trim();
  const account = email.trim();
  if (!iss || !account || iss.includes(":") || account.includes(":")) throw new TypeError("otpauthUri: issuer and email must be non-empty and contain no colon");
  const key = base32Decode(secret);
  if (key === null || key.length === 0) throw new TypeError("otpauthUri: the secret is not base32");
  const params = [
    `secret=${base32Encode(key)}`,
    `issuer=${encodeURIComponent(iss)}`,
    "algorithm=SHA1",
    `digits=${TOTP_DIGITS}`,
    `period=${TOTP_STEP_SECONDS}`,
  ];
  return `otpauth://totp/${encodeURIComponent(iss)}:${encodeURIComponent(account)}?${params.join("&")}`;
}

/** The RFC 6238 time step (T) for a time in milliseconds since the epoch, with T0 = 0. */
export function stepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/**
 * RFC 4226 HOTP value for one counter: HMAC-SHA1 over the 8-byte big-endian counter, dynamic truncation, then the low
 * `digits` decimal digits, zero padded. `digits` is internal: the console always uses 6; the RFC 6238 vectors use 8.
 */
export function hotp(key: Uint8Array, counter: number, digits: number = TOTP_DIGITS): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new RangeError("hotp: the counter must be a non-negative integer");
  if (!Number.isInteger(digits) || digits < 6 || digits > 8) throw new RangeError("hotp: digits must be 6, 7 or 8");
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", key).update(msg).digest();
  const offset = (mac[19] as number) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The TOTP code for a time, from a base32 secret. */
export function totpAt(secret: string, nowMs: number, digits: number = TOTP_DIGITS): string {
  return hotp(secretKey(secret), stepAt(checkedNow(nowMs)), digits);
}

export type TotpRefusal =
  /** Not six digits after removing spaces. */
  | "malformed"
  /** No code within one step of now matches. */
  | "wrong"
  /** The code matches, but only for a step at or before the last one this operator used: a replay. */
  | "replayed";

export type TotpResult = { ok: true; step: number } | { ok: false; reason: TotpRefusal };

/**
 * Checks a code typed by an operator. Accepts the current step and one step either side. Returns the matched step, which
 * the caller stores as the operator's new `lastUsedStep` in the same transaction that opens the session; a later call with
 * that value refuses the same code (and any older one). Every candidate step is compared in constant time and all of them
 * are always computed, so the time taken does not depend on which step matched.
 *
 * A malformed stored secret or clock value is a server fault, not a user mistake, and throws.
 */
export function verifyTotp(secret: string, code: unknown, nowMs: number, lastUsedStep: number | null): TotpResult {
  const key = secretKey(secret);
  const current = stepAt(checkedNow(nowMs));
  if (lastUsedStep !== null && !Number.isSafeInteger(lastUsedStep)) throw new RangeError("verifyTotp: lastUsedStep must be an integer or null");
  const typed = typeof code === "string" ? code.replace(/\s/g, "") : "";
  if (!/^\d{6}$/.test(typed)) return { ok: false, reason: "malformed" };
  const given = Buffer.from(typed, "utf8");
  let accepted: number | null = null;
  let replayed = false;
  for (let step = current - TOTP_DRIFT_STEPS; step <= current + TOTP_DRIFT_STEPS; step++) {
    if (step < 0) continue;
    const match = timingSafeEqual(Buffer.from(hotp(key, step), "utf8"), given);
    if (!match) continue;
    if (lastUsedStep !== null && step <= lastUsedStep) replayed = true;
    else accepted = step; // ascending loop: the latest fresh step wins
  }
  if (accepted !== null) return { ok: true, step: accepted };
  return { ok: false, reason: replayed ? "replayed" : "wrong" };
}

function secretKey(secret: string): Buffer {
  const key = base32Decode(secret);
  if (key === null || key.length === 0) throw new TypeError("TOTP secret is not base32");
  return key;
}

function checkedNow(nowMs: number): number {
  if (!Number.isFinite(nowMs) || nowMs < 0) throw new RangeError("TOTP time must be a non-negative number of milliseconds");
  return nowMs;
}
