// Contract: add a person by hand, the quick lead drawer (CR2-R2.4, CR2-R20, CR2-P8). Implemented by zone ZC; used by ZK and ZG.
// It goes through identity resolution: a new person is created, or a possible match is queued for /review. It never merges
// into an existing person, never adds an identity to one, and never re-activates a withdrawn one. With `ask_via_qr` no basis
// is recorded until the visitor submits the booth form.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { NotBuilt } from "../../platform/contracts.ts";
import type { PersonRef } from "../consent/contracts.ts";

export const MANUAL_CONSENT_METHODS = ["staff_verbal", "card_given", "ask_via_qr"] as const;
export type ManualConsentMethod = (typeof MANUAL_CONSENT_METHODS)[number];

export interface ManualPersonInput {
  name: string;
  phone?: string;
  email?: string;
  organisation?: string;
  /** The quoted value in paise (₹1 = 100). */
  quoteMinor?: number;
  note?: string;
  consentMethod: ManualConsentMethod;
}

export interface ManualPersonResult {
  personId: string;
  /** Set when identity resolution found a possible existing person; a review item is open for it. */
  matched?: PersonRef;
}

export async function createPersonManual(_input: ManualPersonInput, _ctx: WorkspaceContext): Promise<ManualPersonResult> {
  throw new NotBuilt("createPersonManual", "ZC");
}
