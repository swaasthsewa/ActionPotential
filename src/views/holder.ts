// What a receipt link may show and export about its holder (CR1-R41.1, CR1-R42.2, N-07 mitigation, AC-R37.10). Server only.
// A receipt link is a bearer token, and anyone can get one for someone else's email by filling in the booth form with it (N-07).
// So the page and the holder's export show only what the receipts of that link themselves record: their public fields and, for
// the name, email, phone and organisation, a value only when it matches the receipt's own salted hash. That proves the value was
// given on that form. A value the form did not carry (another phone held for the person, a name the business corrected) is never
// shown. After an erasure the salts are gone, so nothing can match and the holder reads "[erased]".
import { fieldHash } from "../modules/consent/receipt/index.ts";
import type { LedgerCheckpoint, SignedReceipt } from "../modules/consent/types.ts";

/** The person's current values, read for matching only; never shown unless a receipt's salted hash matches. */
export interface HolderCandidates {
  name: string | null;
  organisation: string | null;
  emails: string[];
  phones: string[];
}

/** Values proven to have been given on the link's receipts. */
export interface GivenValues {
  name?: string;
  email?: string;
  phone?: string;
  organisation?: string;
}

export const GIVEN_FIELDS = ["name", "email", "phone", "organisation"] as const;
export type GivenField = (typeof GIVEN_FIELDS)[number];

/** The chain head and the newest signed checkpoint of the workspace (AC-R12.8). */
export interface LedgerTip {
  head: { seq: number; hash: string } | null;
  latestCheckpoint: Pick<LedgerCheckpoint, "seq" | "headHash" | "at" | "keyId" | "signature"> | null;
}

export interface HolderStore {
  /** The person's display name, organisation, emails and phones, or null when the person is not in the workspace. */
  candidates(workspaceId: string, personId: string): Promise<HolderCandidates | null>;
  ledgerTip(workspaceId: string): Promise<LedgerTip>;
}

/** The receipts issued with one link: the person's receipts from the same form as the link's own receipt (as the Receipt_Page shows). */
export function linkReceipts(mine: SignedReceipt[], first: SignedReceipt): SignedReceipt[] {
  return mine.filter((r) => r.evidenceRef === first.evidenceRef);
}

const valuesFor = (field: GivenField, c: HolderCandidates): string[] => {
  if (field === "name") return c.name ? [c.name] : [];
  if (field === "organisation") return c.organisation ? [c.organisation] : [];
  return field === "email" ? c.emails : c.phones;
};

/**
 * The values that match a salted field hash on one of the receipts. Receipts without salts (erased) prove nothing. Never throws:
 * a malformed salt or hash simply does not match.
 */
export function givenOnReceipts(receipts: SignedReceipt[], c: HolderCandidates | null): GivenValues {
  const out: GivenValues = {};
  if (!c) return out;
  for (const r of receipts) {
    const salts = r.fieldSalts ?? {};
    for (const field of GIVEN_FIELDS) {
      if (out[field] !== undefined) continue;
      const salt = salts[field];
      const hash = r.fieldHashes?.[field];
      if (typeof salt !== "string" || typeof hash !== "string" || !/^[0-9a-f]+$/.test(salt)) continue;
      const hit = valuesFor(field, c).find((v) => {
        try {
          return fieldHash(salt, v) === hash;
        } catch {
          return false;
        }
      });
      if (hit !== undefined) out[field] = hit;
    }
  }
  return out;
}
