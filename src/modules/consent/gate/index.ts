// Consent_Gate (AC-R36.8, AC-R36.9, AC-R12.4d, AC-R38.5, AC-R38.7, AC-P11). The sole authority on whether a person may receive
// a draft. No setting turns it off, and any doubt or error is a refusal.
// Minors (people.minor_flag, CR1-R2.3, CR1-R46.1): while OWNER DECISION 5 is open a minor has no purpose beyond the
// Guardian_Request (AC-R38.5). The request asks the guardian to agree to admissions follow-ups only, so for a minor:
//   - a revival is always refused, and so is every purpose other than follow_up (the marketing and updates purposes);
//   - a follow_up is allowed only under a live receipt with method guardian_link on that channel. The student's own receipts,
//     if any were recorded before the flag was set, never count.
// The guardian draft (CR-02 W2-F3; CR2-R25.1, CR2-P5; decision D4 = A): with use "guardian" (a draft addressed to the guardian's
// own contact, composeDraft origin "guardian"), admissions_updates is allowed for a minor under the same live guardian_link
// receipt on that channel; the guardian agreed to admissions follow-ups, and the draft goes to them, never to the minor.
// Without use "guardian", admissions_updates stays refused for a minor, and use "guardian" is refused for anyone who is not
// marked as under 18 (there is no guardian to address). Use "campaign" (a campaign's draft) is refused for every minor, as a
// revival is (CR2-P4: eligibleAudience never counts a minor as eligible).
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { ConsentStore } from "../ledger/index.ts";
import type { Channel, ConsentPurpose } from "../types.ts";

export type ConsentDecision = { allowed: true } | { allowed: false; reason: string };

export interface ConsentCheck {
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  /**
   * "revival" when the draft is a revival (AC-R10.5): refused for every minor, with or without a guardian receipt.
   * "guardian" when the draft is addressed to a minor's confirmed guardian (W2-F3): admissions_updates under their receipt.
   * "campaign" when the draft is one of a campaign's (W2-H2): refused for every minor, like a revival, so composeDraft agrees
   * with eligibleAudience, which never counts a minor as eligible (CR2-P4).
   */
  use?: "revival" | "guardian" | "campaign";
}

export interface ConsentGate {
  allow(args: ConsentCheck, ctx: Pick<WorkspaceContext, "workspaceId">): Promise<ConsentDecision>;
}

/** Why a minor is refused (AC-R38.5, AC-R38.7). Fixed sentences, as the gate's other reasons. */
export const MINOR_GATE_REASONS = {
  revival: "this person is marked as under 18, so no revival may be drafted",
  campaign: "this person is marked as under 18, so no campaign message may be drafted",
  purpose: "this person is marked as under 18, and a guardian can agree to admissions follow-ups only",
  no_guardian: "this person is marked as under 18 and no guardian has agreed yet",
} as const;

/** The only purpose a guardian's confirmation covers (AC-R38.4, AC-R38.5): a follow-up about admissions. */
export const GUARDIAN_PURPOSE: ConsentPurpose = "follow_up";
/** The purpose of the draft addressed to the guardian (W2-F3, D4 = A), checked against the guardian's GUARDIAN_PURPOSE receipt. */
export const GUARDIAN_DRAFT_PURPOSE: ConsentPurpose = "admissions_updates";
/** Why a guardian draft is refused for a person who is not marked as under 18. Not a minor reason: it reads as no basis. */
export const NOT_A_MINOR_REASON = "a guardian draft is only for a person marked as under 18";

const deny = (reason: string): ConsentDecision => ({ allowed: false, reason });

/** The receipts' purpose the check reads: a guardian draft of a minor reads the guardian's own receipt purpose. */
const receiptPurposeOf = (args: ConsentCheck, minor: boolean): ConsentPurpose =>
  minor && args.use === "guardian" && args.purpose === GUARDIAN_DRAFT_PURPOSE ? GUARDIAN_PURPOSE : args.purpose;

export function createConsentGate(deps: { store: ConsentStore }): ConsentGate {
  return {
    async allow(args, ctx) {
      try {
        if (!args?.personId || !args.purpose || !args.channel) return deny("consent check needs a person, a purpose and a channel");
        const minor = await deps.store.isMinor(ctx.workspaceId, args.personId);
        if (minor && args.use === "revival") return deny(MINOR_GATE_REASONS.revival);
        if (minor && args.use === "campaign") return deny(MINOR_GATE_REASONS.campaign);
        if (!minor && args.use === "guardian") return deny(NOT_A_MINOR_REASON);
        const guardianDraft = minor && args.use === "guardian" && args.purpose === GUARDIAN_DRAFT_PURPOSE;
        if (minor && args.purpose !== GUARDIAN_PURPOSE && !guardianDraft) return deny(MINOR_GATE_REASONS.purpose);
        const purpose = receiptPurposeOf(args, minor);
        const receipts = (await deps.store.receiptsForPerson(ctx.workspaceId, args.personId)).filter((r) => r.purpose === purpose);
        if (receipts.length === 0) return deny(minor ? MINOR_GATE_REASONS.no_guardian : "no consent receipt for this purpose");
        const events = await deps.store.eventsForReceipts(ctx.workspaceId, receipts.map((r) => r.id));
        // An erasure (AC-R40.6) ends every grant of the person for good.
        if (events.some((e) => e.kind === "erased")) return deny("this person's details were erased");
        // A withdrawal of a purpose covers every channel and every receipt recorded before it.
        const withdrawnAt = Math.max(0, ...events.filter((e) => e.kind === "withdrawn").map((e) => e.seq));
        const granted = receipts.filter(
          (r) => (!minor || r.method === "guardian_link") && events.some((e) => e.receiptId === r.id && e.kind === "granted" && e.seq > withdrawnAt),
        );
        if (granted.some((r) => r.channel === args.channel)) return { allowed: true };
        if (withdrawnAt > 0) return deny("consent was withdrawn for this purpose");
        if (minor && granted.length === 0) return deny(MINOR_GATE_REASONS.no_guardian);
        return deny("no consent receipt for this channel");
      } catch {
        return deny("consent could not be checked");
      }
    },
  };
}
