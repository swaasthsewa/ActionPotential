// KeyService (AC-R27.5, AC-R27.6, AC-R27.2): HKDF-SHA-256 from the consent master key to an Ed25519 key.
// Signing key rotation (CR-02 W3-L8; CR2-R42.2, AC-R14.3, original task 57) and the ledger lock (W3-L6; CR2-R40.1, CR1-R50.4).
// A key is derived from CONSENT_MASTER_KEY, the workspace id and a key id, and never stored. Rotating gives the workspace a new
// key id (rotate_signing_key in migration 0045, the one writer of workspaces.signing_key_id); every receipt and checkpoint keeps
// the key id it was signed with, and that id still derives the same public key, so earlier receipts stay verifiable as long as
// the master key is unchanged. A verifier trusts the keys of signingKeyIds(): the current id and every id a stored row names.
import { createPrivateKey, createPublicKey, hkdfSync } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { withWorkspace, type TxClient } from "../tenancy/index.ts";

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

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => {
  const rows = r && typeof r === "object" ? (r as { rows?: unknown }).rows : undefined;
  return Array.isArray(rows) ? (rows as Row[]) : [];
};

/** The statement of the workspace's ledger lock: a 64-bit advisory key, held to the end of the transaction (migration 0045). */
export const LEDGER_LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";

/** The text the ledger lock hashes. SQL builds the same text as 'ledger:' || workspace_id::text, which is lower case. */
export const ledgerLockKey = (workspaceId: string): string => `ledger:${workspaceId.toLowerCase()}`;

/**
 * Takes the workspace's ledger lock inside the caller's transaction. Every ledger append, checkpoint, erasure request,
 * erase_person and rotate_signing_key takes this one key, so they run one at a time per workspace.
 */
export async function ledgerLock(tx: Pick<TxClient, "query">, workspaceId: string): Promise<void> {
  await tx.query(LEDGER_LOCK_SQL, [ledgerLockKey(workspaceId)]);
}

/** A key id as rotate_signing_key makes it, or as sign-up and demo copies set it. Ids are labels, never secrets. */
export const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export type RotateResult =
  | { ok: true; before: string; keyId: string }
  | { ok: false; code: "not_owner" | "no_workspace" };

const hintOf = (e: unknown): string | undefined => {
  const h = e && typeof e === "object" ? (e as { hint?: unknown }).hint : undefined;
  return typeof h === "string" ? h : undefined;
};

/**
 * Rotates the workspace's signing key through rotate_signing_key (migration 0045): only a current owner member may, the
 * ledger lock is held while the id changes, and one audit row records the old and the new id. New receipts and checkpoints
 * are signed with the new key from the next statement on. Runs in its own workspace transaction, or joins the caller's.
 */
export async function rotateSigningKey(client: TxClient, workspaceId: string, memberId: string): Promise<RotateResult> {
  try {
    return await withWorkspace(client, workspaceId, async (tx) => {
      const row = rowsOf(await tx.query("SELECT before_key_id, key_id FROM rotate_signing_key($1::uuid, $2::uuid)", [workspaceId, memberId]))[0];
      if (!row) return { ok: false, code: "no_workspace" } as const;
      return { ok: true, before: String(row.before_key_id), keyId: String(row.key_id) } as const;
    });
  } catch (e) {
    const hint = hintOf(e);
    if (hint === "not_owner" || hint === "no_workspace") return { ok: false, code: hint };
    throw e;
  }
}

/** The workspace's current key id, and every earlier id a receipt or a checkpoint was signed with, oldest use first. */
export interface SigningKeyIds {
  current: string;
  earlier: string[];
}

/**
 * Reads the key ids to trust for one workspace (call inside withWorkspace). Null when the workspace row is not visible. A key
 * id that does not look like one (KEY_ID) is left out, so a verifier never derives a key from an unexpected label.
 */
export async function signingKeyIds(tx: Pick<TxClient, "query">, workspaceId: string): Promise<SigningKeyIds | null> {
  const ws = rowsOf(await tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [workspaceId]))[0];
  if (!ws || typeof ws.signing_key_id !== "string") return null;
  const current = ws.signing_key_id;
  const used = rowsOf(
    await tx.query(
      "SELECT key_id, min(first_at) AS first_at FROM (" +
        "SELECT key_id, min(captured_at) AS first_at FROM consent_receipts WHERE workspace_id = $1::uuid GROUP BY key_id " +
        "UNION ALL SELECT key_id, min(at) AS first_at FROM ledger_checkpoints WHERE workspace_id = $1::uuid GROUP BY key_id" +
        ") k GROUP BY key_id ORDER BY min(first_at), key_id",
      [workspaceId],
    ),
  );
  const earlier = used.map((r) => String(r.key_id)).filter((id) => id !== current && KEY_ID.test(id));
  return { current, earlier };
}

/** keyId to SPKI PEM for each id, the form the Ledger_Verifier pins trusted keys in (trustedPublicKeys). */
export function publicKeysPem(keys: KeyService, workspaceId: string, keyIds: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of keyIds) out[id] ??= keys.publicKey(workspaceId, id).export({ type: "spki", format: "pem" }).toString();
  return out;
}
