// KeyService (AC-R27.5, AC-R27.6, AC-R27.2): HKDF-SHA-256 from the consent master key to an Ed25519 key.
import { createPrivateKey, createPublicKey, hkdfSync } from "node:crypto";
import type { KeyObject } from "node:crypto";

// PKCS#8 prefix for an Ed25519 private key; the 32-byte seed follows.
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function deriveSeed(masterKey: string, workspaceId: string, signingKeyId: string): Buffer {
  if (!masterKey) throw new Error("consent master key is empty");
  return Buffer.from(hkdfSync("sha256", masterKey, workspaceId, signingKeyId, 32));
}

export interface KeyService {
  signingKey(workspaceId: string, signingKeyId: string): KeyObject;
  publicKey(workspaceId: string, signingKeyId: string): KeyObject;
}

export function createKeyService(masterKey: string): KeyService {
  const signingKey = (workspaceId: string, signingKeyId: string): KeyObject =>
    createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519_PREFIX, deriveSeed(masterKey, workspaceId, signingKeyId)]),
      format: "der",
      type: "pkcs8",
    });
  return {
    signingKey,
    publicKey: (workspaceId, signingKeyId) => createPublicKey(signingKey(workspaceId, signingKeyId)),
  };
}
