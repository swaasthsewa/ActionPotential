// Operator session rules (CR1-R53.1, CR1-R53.2), pure: the token and its stored hash, the idle and hard limits, the
// cookie (re-exported from ops-cookie.ts, which stays edge-safe), the email allow-list and the sign-in rate limits.
import { randomBytes } from "node:crypto";
import { hashSessionToken } from "../platform/auth/session.ts";
import { AuthRefusal, normaliseEmail } from "../platform/auth/signup.ts";
import { createRateLimiter, ipKeyOf, type LimitResult, type RateLimiter } from "../platform/security/rate-limit.ts";
import { OPS_HARD_LIMIT_MS, OPS_IDLE_MS } from "./ops-cookie.ts";

export {
  OPS_COOKIE,
  OPS_COOKIE_PATHS,
  OPS_HARD_LIMIT_MS,
  OPS_IDLE_MS,
  clearOpsSessionCookies,
  isOpsPath,
  opsSessionCookies,
  opsTokenFromCookieHeader,
} from "./ops-cookie.ts";

export interface NewOpsSession {
  /** Goes to the browser in the `ap_ops` cookies, never stored. */
  token: string;
  /** SHA-256 of the token, hex: the only form stored. The same hash as workspace sessions use. */
  tokenHash: string;
}

/** 32 random bytes, base64url (43 characters), and its hash for the store. */
export function newOpsSession(): NewOpsSession {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashOpsToken(token) };
}

/** The stored form of a token read from the cookie, for the session lookup. */
export function hashOpsToken(token: string): string {
  return hashSessionToken(token);
}

export type OpsSessionState = "ok" | "idle" | "expired";

export interface OpsSessionTimes {
  createdAt: Date | number;
  lastSeenAt: Date | number;
  nowMs: number;
}

/**
 * Whether a stored session may be used now. `expired`: 8 hours or more since sign-in (checked first, because it cannot be
 * extended). `idle`: 30 minutes or more since the last request. Either way the caller deletes the session and asks for a
 * new sign-in. Times that are not finite, or a last-seen time before sign-in, count as expired (fail closed).
 */
export function sessionState({ createdAt, lastSeenAt, nowMs }: OpsSessionTimes): OpsSessionState {
  const created = typeof createdAt === "number" ? createdAt : createdAt.getTime();
  const seen = typeof lastSeenAt === "number" ? lastSeenAt : lastSeenAt.getTime();
  if (![created, seen, nowMs].every(Number.isFinite) || seen < created) return "expired";
  if (nowMs - created >= OPS_HARD_LIMIT_MS) return "expired";
  if (nowMs - seen >= OPS_IDLE_MS) return "idle";
  return "ok";
}

/** The email in the form the allow-list and the limiter compare: trimmed and lower case (ASCII). Null when not an email. */
export function normaliseOpsEmail(raw: unknown): string | null {
  try {
    return normaliseEmail(raw);
  } catch (e) {
    if (e instanceof AuthRefusal) return null;
    throw e;
  }
}

/** True when the email is on OPS_ALLOWED_EMAILS, ignoring case and surrounding spaces. An empty list allows nobody. */
export function emailAllowed(email: unknown, allowed: readonly string[]): boolean {
  const e = normaliseOpsEmail(email);
  if (e === null) return false;
  return allowed.some((a) => normaliseOpsEmail(a) === e);
}

export interface LimitPolicy {
  limit: number;
  windowMs: number;
}

/**
 * Sign-in attempts allowed per client address and per email (CR1-R53.2), counted on every attempt in a fixed window.
 * Stricter than workspace sign-in (10 a minute each): there are few operators, a person needs one or two tries, and each
 * try guesses a password and a TOTP code. Per email is lower than per address so rotating addresses does not help, while
 * an address shared by two operators still gets through.
 */
export const OPS_SIGNIN_LIMITS: Readonly<{ perAddress: LimitPolicy; perEmail: LimitPolicy }> = {
  perAddress: { limit: 10, windowMs: 15 * 60_000 },
  perEmail: { limit: 5, windowMs: 15 * 60_000 },
};

export interface OpsSignInLimiters {
  address: RateLimiter;
  email: RateLimiter;
}

/** One pair per Web process, built from the policy with the existing fixed-window limiter. */
export function createOpsSignInLimiters(nowMs: () => number, policy = OPS_SIGNIN_LIMITS): OpsSignInLimiters {
  return {
    address: createRateLimiter(policy.perAddress.limit, policy.perAddress.windowMs, nowMs),
    email: createRateLimiter(policy.perEmail.limit, policy.perEmail.windowMs, nowMs),
  };
}

/**
 * Counts one sign-in attempt against the address (IPv6 by /64, as elsewhere) and, when the email is an email, against the
 * email. Refuses with when to retry. These limiters are separate from the workspace sign-in ones, so the two never share
 * a count.
 */
export function checkOpsSignIn(limiters: OpsSignInLimiters, ip: string, email: unknown): LimitResult {
  const a = limiters.address.hit(`ip:${ipKeyOf(ip)}`);
  if (!a.allowed) return a;
  const e = normaliseOpsEmail(email);
  return e === null ? a : limiters.email.hit(`email:${e}`);
}
