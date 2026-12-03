// Contract: add a person by hand, the quick lead drawer (CR2-R2.4, CR2-R20, CR2-P8). Implemented by zone ZC; used by ZK and ZG.
// It goes through identity resolution: a new person is created, or a possible match is queued for /review. It never merges
// into an existing person, never adds an identity to one, and never re-activates a withdrawn one. With `ask_via_qr` no basis
// is recorded until the visitor submits the booth form.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { manualPeopleService } from "./manual.ts";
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

/**
 * Built by ZC in W2-C4 (src/modules/people/manual.ts, manual-pg.ts): the service this process wired with configureManualPeople.
 * Name the member who adds the person with `enteredBy(ctx, memberId)` (manual.ts); staff_verbal and card_given need one. Input
 * it does not take throws ManualPersonRefused with a fixed code, and nothing is stored.
 */
export async function createPersonManual(input: ManualPersonInput, ctx: WorkspaceContext): Promise<ManualPersonResult> {
  return (await manualPeopleService())(input, ctx);
}
