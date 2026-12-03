// Contract: the verification key bundle of the signed-in workspace (CR2-R2.6, CR2-R29). Implemented by zone ZI; used by ZH (the
// printable receipt) and ZI's own /verify. Decision D2 (owner, 2026-12-03): nothing is public. The bundle is read only inside
// a signed-in workspace (the owner, and a judge in their own demo copy) to verify that workspace's exports; no route serves it
// to the public, and no key is published.
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import { NotBuilt } from "../../../platform/contracts.ts";

export interface VerificationKeyBundle {
  keyId: string;
  /** The workspace's Ed25519 public key, base64url. */
  publicKey: string;
  /** Ledger checkpoints the export can be checked against, newest first. */
  checkpoints: { seq: number; headHash: string; signedAt: string }[];
}

export async function verificationKeyBundle(_ctx: WorkspaceContext): Promise<VerificationKeyBundle | null> {
  throw new NotBuilt("verificationKeyBundle", "ZI");
}
