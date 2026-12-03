// Encrypted storage of operator TOTP secrets (CR1-R53.3): AES-256-GCM under the key in OPS_TOTP_KEY.
//
// Key format: OPS_TOTP_KEY is exactly 32 random bytes in standard base64 (44 characters, ending in one `=`), made with
// `openssl rand -base64 32`. It is used as the AES key directly. A passphrase with a key derivation step was not chosen:
// the value comes from SSM, not from a person, so a full-entropy key is easy to provide, and a strict format turns a
// truncated or mistyped parameter into a start-up error instead of a weaker key. src/platform/config checks the format.
//
// Box format: `v1.<iv>.<tag>.<ciphertext>`, each part base64url without padding. The IV is 12 random bytes per
// encryption and the tag is the full 16 bytes. The version lets a later key or algorithm change read old rows.
// An optional context string (for example the operator's email) is bound as additional authenticated data, so a box
// copied onto another operator's row does not open there.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const SECRET_BOX_VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const B64URL = /^[A-Za-z0-9_-]*$/;

/** Thrown when a box cannot be opened. The message never contains the key, the box or the plaintext. */
export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretBoxError";
  }
}

/** A 32-byte AES key from the OPS_TOTP_KEY text (see the format above). Throws without echoing the value. */
export function secretBoxKey(base64: string): Buffer {
  const text = base64.trim();
  const key = Buffer.from(text, "base64");
  // Buffer.from skips characters outside the alphabet, so re-encode to insist on the canonical text.
  if (key.length !== KEY_BYTES || key.toString("base64") !== text) {
    throw new SecretBoxError("OPS_TOTP_KEY must be 32 bytes in base64 (openssl rand -base64 32)");
  }
  return key;
}

/** Encrypts a secret. A fresh random IV each call, so the same secret never gives the same box. */
export function sealSecret(key: Buffer, plaintext: string, context = ""): string {
  checkKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(context));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [SECRET_BOX_VERSION, iv, tag, ct].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

/** Decrypts a box made by sealSecret with the same key and context. Any change to the box, key or context is refused. */
export function openSecret(key: Buffer, box: string, context = ""): string {
  checkKey(key);
  const parts = box.split(".");
  if (parts.length !== 4 || parts[0] !== SECRET_BOX_VERSION) throw new SecretBoxError("the stored secret is not a v1 box");
  const [ivText, tagText, ctText] = parts.slice(1) as [string, string, string];
  if (![ivText, tagText, ctText].every((p) => B64URL.test(p))) throw new SecretBoxError("the stored secret is not a v1 box");
  const iv = Buffer.from(ivText, "base64url");
  const tag = Buffer.from(tagText, "base64url");
  const ct = Buffer.from(ctText, "base64url");
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new SecretBoxError("the stored secret is not a v1 box");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad(context));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretBoxError("the stored secret could not be opened: wrong key or changed data");
  }
}

function checkKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) throw new SecretBoxError("the secret box key must be 32 bytes");
}

// The version is authenticated too, so a v1 box cannot be relabelled as a later version.
function aad(context: string): Buffer {
  return Buffer.from(`ap-ops-totp:${SECRET_BOX_VERSION}:${context}`, "utf8");
}
