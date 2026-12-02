// Consent_Gate (AC-R36.8, AC-R36.9, AC-R12.4d, AC-R38.5, AC-R38.7, AC-P11). The sole authority on whether a person may receive
// a draft. No setting turns it off, and any doubt or error is a refusal.
// Minors (people.minor_flag, CR1-R2.3, CR1-R46.1): while OWNER DECISION 5 is open a minor has no purpose beyond the
// Guardian_Request (AC-R38.5). The request asks the guardian to agree to admissions follow-ups only, so for a minor:
//   - a revival is always refused, and so is every purpose other than follow_up (the marketing and updates purposes);
//   - a follow_up is allowed only under a live receipt with method guardian_link on that channel. The student's own receipts,
//     if any were recorded before the flag was set, never count.
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { ConsentStore } from "../ledger/index.ts";
import type { Channel, ConsentPurpose } from "../types.ts";

export type ConsentDecision = { allowed: true } | { allowed: false; reason: string };

export interface ConsentCheck {
  personId: string;
  purpose: ConsentPurpose;
  channel: Channel;
  /** "revival" when the draft is a revival (AC-R10.5): refused for every minor, with or without a guardian receipt. */
  use?: "revival";
}

export interface ConsentGate {
  allow(args: ConsentCheck, ctx: Pick<WorkspaceContext, "workspaceId">): Promise<ConsentDecision>;
}

/** Why a minor is refused (AC-R38.5, AC-R38.7). Fixed sentences, as the gate's other reasons. */
export const MINOR_GATE_REASONS = {
  revival: "this person is marked as under 18, so no revival may be drafted",
  purpose: "this person is marked as under 18, and a guardian can agree to admissions follow-ups only",
  no_guardian: "this person is marked as under 18 and no guardian has agreed yet",
} as const;

/** The only purpose a guardian's confirmation covers (AC-R38.4, AC-R38.5): a follow-up about admissions. */
export const GUARDIAN_PURPOSE: ConsentPurpose = "follow_up";

const deny = (reason: string): ConsentDecision => ({ allowed: false, reason });

export function createConsentGate(deps: { store: ConsentStore }): ConsentGate {
  return {
    async allow(args, ctx) {
      try {
        if (!args?.personId || !args.purpose || !args.channel) return deny("consent check needs a person, a purpose and a channel");
        const minor = await deps.store.isMinor(ctx.workspaceId, args.personId);
        if (minor && args.use === "revival") return deny(MINOR_GATE_REASONS.revival);
        if (minor && args.purpose !== GUARDIAN_PURPOSE) return deny(MINOR_GATE_REASONS.purpose);
        const receipts = (await deps.store.receiptsForPerson(ctx.workspaceId, args.personId)).filter((r) => r.purpose === args.purpose);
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
