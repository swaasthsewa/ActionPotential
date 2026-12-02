// The public verifier behind POST /api/trust/verify (CR1-R40.2, original task 44, AC-R12.11, CR1-R39.5). Pure: text in, answer out.
// Anyone may post a Ledger_Export here, so the keys are pinned to the published sample key: only a copy signed with it can pass,
// and a copy from a real workspace can never be vouched for by this page. Nothing is read from or written to any store.
import { verifyExport, verifyLedger, type LedgerExport, type PlainVerifyResult } from "../modules/consent/verifier/index.ts";
import { samplePublicKeys } from "../modules/consent/sample-key.ts";

/** The largest body the public verifier reads: the sample ledger is a few KB, and an uploaded real export is refused above this. */
export const TRUST_MAX_BYTES = 256 * 1024;
/** Requests per minute per IP; the edge guard holds the bucket (OPEN_LIMITED_ROUTES in src/platform/security/edge-guard.ts). */
export const TRUST_VERIFY_PER_MINUTE = 20;

export const TRUST_ERRORS = {
  too_big: "The copy is larger than 256 KB, so it was not read. This public check is for the sample ledger and small exports.",
  length: "The request did not say how large it is, so it was refused before it was read. Choose the file again.",
  not_json: "The copy is not valid JSON, so it was not checked.",
  unavailable: "The copy could not be checked right now. Nothing was stored. Try again in a moment.",
  rate_limited: "Too many checks from this address. Try again in a minute.",
} as const;

export type TrustAnswer = { ok: boolean; brokenAt: number | null; reason: string; kind?: string };
export interface TrustVerifyResult {
  status: 200 | 400 | 413;
  body: TrustAnswer;
}

let pinned: Record<string, string> | undefined;
const sampleKeysPinned = (): Record<string, string> => (pinned ??= samplePublicKeys());

/**
 * Checks a posted copy against the sample key. A copy whose receipts name another key fails at that seq; when the copy is at least
 * consistent with the keys it carries, the reason says so and points the owner to `/consent`, so a judge's own export reads as
 * "not signed with the sample key", never as "tampered".
 */
export function trustVerifyAction(text: string): TrustVerifyResult {
  if (Buffer.byteLength(text, "utf8") > TRUST_MAX_BYTES) return { status: 413, body: { ok: false, brokenAt: null, reason: TRUST_ERRORS.too_big } };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { status: 400, body: { ok: false, brokenAt: null, reason: TRUST_ERRORS.not_json } };
  }
  const r: PlainVerifyResult = verifyExport(data, { trustedPublicKeys: sampleKeysPinned() });
  if (r.ok) return { status: 200, body: { ok: true, brokenAt: null, reason: "Every link, signature and checkpoint checks out against the published sample key." } };
  if (r.kind === "key_missing") {
    const own = verifyLedger(data as LedgerExport);
    if (own.ok) {
      return {
        status: 200,
        body: {
          ok: false,
          brokenAt: r.brokenAt,
          kind: r.kind,
          reason: `Seq ${r.brokenAt} is signed with a key other than the sample key, so this public page cannot vouch for it. Inside the copy every link and signature checks out against the keys it carries; the owner can check it against the workspace key on the consent page.`,
        },
      };
    }
  }
  return { status: 200, body: { ok: false, brokenAt: r.brokenAt, reason: r.reason, kind: r.kind } };
}
