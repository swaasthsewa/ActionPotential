// The verification key bundle of one workspace (CR-02 W2-I2; CR2-R29.1, CR2-R29.3, decision D2: nothing public). Built by zone ZI
// behind src/modules/consent/ledger/contracts.ts. The bundle holds the workspace's signing key id, its Ed25519 public key and its
// ledger checkpoints, newest first. The public key is derived exactly as the ledger derives it (HKDF-SHA-256 from the consent
// master key and workspaces.signing_key_id, src/platform/keys); only the public half leaves this module, as the raw 32 bytes in
// base64url (the JWK `x` member). Every read runs in withWorkspace for the caller's own workspace, so forced row-level security
// hides any other workspace: asking for another workspace's id inside this scope reads nothing and answers null.
import { createPublicKey, type KeyObject } from "node:crypto";
import { withWorkspace, type TxClient } from "../../../platform/tenancy/index.ts";
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { KeyService } from "../../../platform/keys/index.ts";
import type { VerificationKeyBundle } from "./contracts.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

export type KeyBundleFn = (ctx: WorkspaceContext) => Promise<VerificationKeyBundle | null>;

const B64URL = /^[A-Za-z0-9_-]{43}$/;

/** The raw Ed25519 public key in base64url (43 characters). Refuses anything that is not an Ed25519 public key. */
export function encodePublicKey(key: KeyObject): string {
  if (key.type !== "public" || key.asymmetricKeyType !== "ed25519") throw new Error("not an Ed25519 public key");
  const x = key.export({ format: "jwk" }).x;
  if (typeof x !== "string" || !B64URL.test(x)) throw new Error("not an Ed25519 public key");
  return x;
}

/** The bundle's public key as a KeyObject, or null when the text is not a raw Ed25519 public key in base64url. Never throws. */
export function decodePublicKey(publicKey: string): KeyObject | null {
  if (typeof publicKey !== "string" || !B64URL.test(publicKey)) return null;
  try {
    return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
  } catch {
    return null;
  }
}

/** The bundle's public key as SPKI PEM, the form the Ledger_Verifier pins keys in. Null when the key does not decode. */
export function bundlePublicKeyPem(bundle: Pick<VerificationKeyBundle, "publicKey">): string | null {
  const key = decodePublicKey(bundle.publicKey);
  return key ? key.export({ type: "spki", format: "pem" }).toString() : null;
}

/**
 * Reads the bundle in one read-only workspace transaction: workspaces.signing_key_id (RLS limits ap_app to its own row) and every
 * ledger checkpoint, newest first. Null when the workspace row is not visible in this scope. Writes nothing.
 */
export async function readKeyBundle(client: TxClient, keys: KeyService, workspaceId: string): Promise<VerificationKeyBundle | null> {
  const read = await withWorkspace(client, workspaceId, async (tx) => {
    const ws = rowsOf(await tx.query("SELECT signing_key_id FROM workspaces WHERE id = $1::uuid", [workspaceId]))[0];
    if (!ws || ws.signing_key_id == null) return null;
    const cps = rowsOf(
      await tx.query("SELECT seq, encode(head_hash, 'hex') AS head_hash, at FROM ledger_checkpoints WHERE workspace_id = $1::uuid ORDER BY seq DESC", [workspaceId]),
    );
    return { keyId: String(ws.signing_key_id), cps };
  });
  if (!read) return null;
  return {
    keyId: read.keyId,
    // The public half only: KeyService derives the private key, and createPublicKey inside it drops the private part.
    publicKey: encodePublicKey(keys.publicKey(workspaceId, read.keyId)),
    checkpoints: read.cps.map((r) => ({ seq: Number(r.seq), headHash: String(r.head_hash), signedAt: iso(r.at) })),
  };
}

/** The bundle reader on a workspace client: it reads only the context's own workspace. */
export function createKeyBundleReader(deps: { client: TxClient; keys: KeyService }): KeyBundleFn {
  return (ctx) => readKeyBundle(deps.client, deps.keys, ctx.workspaceId);
}

// ─── The contract's binding (like configureReminders and configureOwnWorkspace) ───

/** Thrown by verificationKeyBundle before configureKeyBundle has run in this process. */
export class KeyBundleNotConfigured extends Error {
  constructor() {
    super("the verification key bundle is not configured in this process: call configureKeyBundle first (src/modules/consent/ledger/key-bundle.ts)");
    this.name = "KeyBundleNotConfigured";
  }
}

type Factory = () => KeyBundleFn | Promise<KeyBundleFn>;
let factory: Factory | null = null;

/**
 * Sets the reader the contract uses, once per process (the Web process: createKeyBundleReader on workspaceClient() and the
 * KeyService of CONSENT_MASTER_KEY, in src/web-data.ts). Null clears it (tests).
 */
export function configureKeyBundle(f: Factory | null): void {
  factory = f;
}

/** The configured reader, for contracts.ts. */
export async function keyBundleReader(): Promise<KeyBundleFn> {
  if (!factory) throw new KeyBundleNotConfigured();
  return factory();
}
