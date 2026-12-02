// Ledger_Checkpoints (original task 33.1; AC-R12.8, AC-R26.1b, AC-R32.7, AC-R37.8, CR1-R40.1). A checkpoint signs the chain head
// (seq and hash) with the Workspace signing key, derived from CONSENT_MASTER_KEY exactly as for receipts: Ed25519 over a SHA-256
// digest of canonical JSON. The hourly Scheduler job and every erasure write one; nothing is written while the head has not moved.
// Checkpoints are append-only in Postgres (migration 0003 triggers) and are carried in the Ledger_Export, so the verifier can tell
// when events were removed from the end of a chain or the chain was rewritten (AC-P8b).
import { randomUUID, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import type { Schedule } from "../../../scheduler.ts";
import type { Handler } from "../../../platform/jobs/index.ts";
import { now, type WorkspaceContext } from "../../../platform/clock/index.ts";
import type { KeyService } from "../../../platform/keys/index.ts";
import { canonicalBytes, sha256Hex, verifyDigestSignature } from "../receipt/index.ts";
import type { LedgerCheckpoint } from "../types.ts";

export const LEDGER_CHECKPOINT_QUEUE = "ledger_checkpoint";

const p2 = (n: number): string => String(n).padStart(2, "0");
/** One job per UTC hour, for example `hourly:2026-12-01T09` (AC-R32.7). */
export const hourlyLedgerCheckpoint: Schedule = {
  queue: LEDGER_CHECKPOINT_QUEUE,
  keyFor: (at) => `hourly:${at.getUTCFullYear()}-${p2(at.getUTCMonth() + 1)}-${p2(at.getUTCDate())}T${p2(at.getUTCHours())}`,
};

type Signed = Pick<LedgerCheckpoint, "workspaceId" | "seq" | "headHash" | "at" | "keyId">;

/** SHA-256 over the canonical JSON of what a checkpoint commits to. The `type` member keeps it apart from a receipt digest. */
export function checkpointDigest(c: Signed): string {
  return sha256Hex(
    canonicalBytes({ type: "action-potential/ledger-checkpoint/v1", workspace_id: c.workspaceId, seq: c.seq, head_hash: c.headHash, at: c.at, key_id: c.keyId }),
  );
}

export function signCheckpoint(c: Signed, key: KeyObject): string {
  return sign(null, Buffer.from(checkpointDigest(c), "hex"), key).toString("hex");
}

/** True when the checkpoint's signature is valid for its own fields under `publicKey`. Never throws. */
export function verifyCheckpointSignature(c: LedgerCheckpoint, publicKey: KeyObject): boolean {
  try {
    return verifyDigestSignature(checkpointDigest(c), c.signature, publicKey);
  } catch {
    return false;
  }
}

export interface ChainHead {
  seq: number;
  hash: string;
}

/** Runs inside the ledger's per-workspace lock, so the head cannot move between reading and signing it. */
export interface CheckpointTx {
  head(): Promise<ChainHead | null>;
  latest(): Promise<LedgerCheckpoint | null>;
  /** workspaces.signing_key_id, the key receipts are signed with. */
  signingKeyId(): Promise<string>;
  insert(c: LedgerCheckpoint): Promise<void>;
}

export interface CheckpointStore {
  /** Must take the same lock as ConsentStore.withLock and join the caller's transaction when there is one. */
  withLock<T>(workspaceId: string, fn: (tx: CheckpointTx) => Promise<T>): Promise<T>;
  latest(workspaceId: string): Promise<LedgerCheckpoint | null>;
  /** Every checkpoint, oldest seq first. */
  all(workspaceId: string): Promise<LedgerCheckpoint[]>;
}

export interface CheckpointWriter {
  /**
   * Signs and stores a checkpoint of the current head, or returns null when the chain is empty or the latest checkpoint already
   * covers the head (idempotent). Throws when the stored chain is shorter than its latest checkpoint: that is a break to report,
   * never something to paper over with a new checkpoint.
   */
  writeIfMoved(ctx: WorkspaceContext): Promise<LedgerCheckpoint | null>;
}

export class ChainShorterThanCheckpoint extends Error {
  constructor(head: number, checkpoint: number) {
    super(`the stored chain ends at seq ${head} but a checkpoint covers seq ${checkpoint}`);
    this.name = "ChainShorterThanCheckpoint";
  }
}

export function createCheckpointWriter(deps: { store: CheckpointStore; keys: KeyService; system?: () => Date; newId?: () => string }): CheckpointWriter {
  const newId = deps.newId ?? randomUUID;
  return {
    writeIfMoved: (ctx) =>
      deps.store.withLock(ctx.workspaceId, async (tx) => {
        const head = await tx.head();
        const latest = await tx.latest();
        if (latest && (!head || latest.seq > head.seq)) throw new ChainShorterThanCheckpoint(head?.seq ?? 0, latest.seq);
        if (!head) return null;
        if (latest && latest.seq === head.seq) {
          if (latest.headHash === head.hash) return null;
          throw new Error(`the stored head at seq ${head.seq} differs from its checkpoint`);
        }
        const keyId = await tx.signingKeyId();
        const fields: Signed = { workspaceId: ctx.workspaceId, seq: head.seq, headHash: head.hash, at: now(ctx, deps.system).toISOString(), keyId };
        const checkpoint: LedgerCheckpoint = { id: newId(), ...fields, signature: signCheckpoint(fields, deps.keys.signingKey(ctx.workspaceId, keyId)) };
        await tx.insert(checkpoint);
        return checkpoint;
      }),
  };
}

/**
 * The Worker handler for LEDGER_CHECKPOINT_QUEUE. `storeFor` builds the store on the job's workspace transaction, so the
 * checkpoint commits with the job. `context` reads the workspace clock offset.
 */
export function ledgerCheckpointHandler(deps: {
  keys: KeyService;
  storeFor: (tx: Parameters<Handler>[1]) => CheckpointStore;
  context: (tx: Parameters<Handler>[1], workspaceId: string) => Promise<WorkspaceContext>;
  system?: () => Date;
}): Handler {
  return async (job, tx) => {
    const ctx = await deps.context(tx, job.workspaceId);
    await createCheckpointWriter({ store: deps.storeFor(tx), keys: deps.keys, system: deps.system }).writeIfMoved(ctx);
  };
}

/** What `/consent` shows for the latest checkpoint (AC-R12.8). The page agent renders it. */
export interface CheckpointView {
  seq: number;
  headHash: string;
  /** First 16 hex characters, as the chain track shows hashes. */
  headHashShort: string;
  at: string;
  keyId: string;
  /** Checked against the key derived from CONSENT_MASTER_KEY, never a key read from the data. */
  signatureValid: boolean;
  sentence: string;
}

export function checkpointView(c: LedgerCheckpoint | null, keys: KeyService): CheckpointView | null {
  if (!c) return null;
  let valid = false;
  try {
    valid = verifyCheckpointSignature(c, keys.publicKey(c.workspaceId, c.keyId));
  } catch {
    valid = false;
  }
  return {
    seq: c.seq,
    headHash: c.headHash,
    headHashShort: c.headHash.slice(0, 16),
    at: c.at,
    keyId: c.keyId,
    signatureValid: valid,
    sentence: valid
      ? `The latest signed checkpoint covers events 1 to ${c.seq}. Removing any of them, including the newest, is found by the check.`
      : `The latest checkpoint, at event ${c.seq}, does not carry a valid signature from this workspace's key.`,
  };
}
