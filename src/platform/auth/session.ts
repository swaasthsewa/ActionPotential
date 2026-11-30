// Sessions (AC-R33.7): a random token in an HttpOnly cookie; only its SHA-256 hash is stored in Postgres.
import { createHash, randomBytes } from "node:crypto";
import type { Role } from "./roles.ts";
import { SESSION_COOKIE } from "./cookie.ts";

export { SESSION_COOKIE, tokenFromCookieHeader } from "./cookie.ts";
export const SESSION_DAYS = 14;
const DAY_MS = 86_400_000;

export interface SessionInfo {
  userId: string;
  workspaceId: string;
  memberId: string;
  role: Role;
}

export interface NewSession {
  /** Goes to the browser, never stored. */
  token: string;
  /** Stored. */
  tokenHash: string;
  expiresAt: Date;
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** 256 random bits. */
export function newSession(now: Date): NewSession {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashSessionToken(token), expiresAt: new Date(now.getTime() + SESSION_DAYS * DAY_MS) };
}

export function sessionCookie(token: string, expiresAt: Date): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Expires=${expiresAt.toUTCString()}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}
