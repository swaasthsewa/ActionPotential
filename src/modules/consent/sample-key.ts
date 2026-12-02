// The fixed sample signing key for the sample ledger on `/trust` (CR1-R39.5, design "Sample_Data": "the sample ledger with
// hashes and signatures from a fixed sample key"). It is public on purpose: the sample ledger is synthetic, signs nothing real,
// and anyone may re-derive the key to check the sample. Real workspaces derive their keys from CONSENT_MASTER_KEY instead.
import { createKeyService, type KeyService } from "../../platform/keys/index.ts";

/** Not a secret: the published seed for the sample ledger's key, never used for a real workspace. */
export const SAMPLE_LEDGER_SEED = "action-potential/sample-ledger/v1/not-a-secret";
export const SAMPLE_WORKSPACE_ID = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
export const SAMPLE_KEY_ID = "sample-k1";

/** The KeyService that signs the sample ledger at build time. */
export function sampleKeys(): KeyService {
  return createKeyService(SAMPLE_LEDGER_SEED);
}

/** keyId -> SPKI PEM for the sample key, to pin with verifyExport(copy, { trustedPublicKeys: samplePublicKeys() }). */
export function samplePublicKeys(): Record<string, string> {
  return { [SAMPLE_KEY_ID]: sampleKeys().publicKey(SAMPLE_WORKSPACE_ID, SAMPLE_KEY_ID).export({ type: "spki", format: "pem" }).toString() };
}
