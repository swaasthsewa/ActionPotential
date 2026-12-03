// Contract: the verification key bundle of the signed-in workspace (CR2-R2.6, CR2-R29). Implemented by zone ZI; used by ZH (the
// printable receipt) and ZI's own /verify. Decision D2 (owner, 2026-12-03): nothing is public. The bundle is read only inside
// a signed-in workspace (the owner, and a judge in their own demo copy) to verify that workspace's exports; no route serves it
// to the public, and no key is published.
// Built by ZI in W2-I2 (src/modules/consent/ledger/key-bundle.ts): the reader a process wires once with configureKeyBundle,
// which reads inside the context's own workspace scope. Unwired, a call is refused with KeyBundleNotConfigured.
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import { keyBundleReader } from "./key-bundle.ts";

export interface VerificationKeyBundle {
  keyId: string;
  /** The workspace's Ed25519 public key, base64url. */
  publicKey: string;
  /**
   * CR-02 W3-L8 (CR2-R42.2): the workspace's earlier keys, oldest first, one for every other key id a stored receipt or
   * checkpoint was signed with (src/platform/keys signingKeyIds), so receipts signed before a key rotation still verify.
   * Absent or empty when the workspace never rotated.
   */
  earlierKeys?: { keyId: string; publicKey: string }[];
  /** Ledger checkpoints the export can be checked against, newest first. */
  checkpoints: { seq: number; headHash: string; signedAt: string }[];
}

export async function verificationKeyBundle(ctx: WorkspaceContext): Promise<VerificationKeyBundle | null> {
  return (await keyBundleReader())(ctx);
}
