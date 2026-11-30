// Public tokens (AC-R25.6): 128 random bits, only the SHA-256 hash is stored.
import { createHash, randomBytes } from "node:crypto";

export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(16).toString("base64url");
  return { token, hash: hashToken(token) };
}
