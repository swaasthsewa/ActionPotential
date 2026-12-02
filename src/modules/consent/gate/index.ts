// Consent_Gate (AC-R36.8, AC-R36.9, AC-R12.4d). The sole authority on whether a person may receive a draft.
// No setting turns it off, and any doubt or error is a refusal.
import type { WorkspaceContext } from "../../../platform/clock/index.ts";
import type { ConsentStore } from "../ledger/index.ts";
import type { Channel, ConsentPurpose } from "../types.ts";

export type ConsentDecision = { allowed: true } | { allowed: false; reason: string };

export interface ConsentGate {
  allow(args: { personId: string; purpose: ConsentPurpose; channel: Channel }, ctx: Pick<WorkspaceContext, "workspaceId">): Promise<ConsentDecision>;
}

const deny = (reason: string): ConsentDecision => ({ allowed: false, reason });

export function createConsentGate(deps: { store: ConsentStore }): ConsentGate {
  return {
    async allow(args, ctx) {
      try {
        if (!args?.personId || !args.purpose || !args.channel) return deny("consent check needs a person, a purpose and a channel");
        const receipts = (await deps.store.receiptsForPerson(ctx.workspaceId, args.personId)).filter((r) => r.purpose === args.purpose);
        if (receipts.length === 0) return deny("no consent receipt for this purpose");
        const events = await deps.store.eventsForReceipts(ctx.workspaceId, receipts.map((r) => r.id));
        // An erasure (AC-R40.6) ends every grant of the person for good.
        if (events.some((e) => e.kind === "erased")) return deny("this person's details were erased");
        // A withdrawal of a purpose covers every channel and every receipt recorded before it.
        const withdrawnAt = Math.max(0, ...events.filter((e) => e.kind === "withdrawn").map((e) => e.seq));
        const live = receipts.filter(
          (r) => r.channel === args.channel && events.some((e) => e.receiptId === r.id && e.kind === "granted" && e.seq > withdrawnAt),
        );
        if (live.length > 0) return { allowed: true };
        if (withdrawnAt > 0) return deny("consent was withdrawn for this purpose");
        return deny("no consent receipt for this channel");
      } catch {
        return deny("consent could not be checked");
      }
    },
  };
}
