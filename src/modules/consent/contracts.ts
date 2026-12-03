// Contract: who may receive a message for a purpose on a channel (CR2-R2.3, CR2-R27, CR2-P4). Implemented by zone ZF; used by
// ZH (campaigns) and ZC. It reads the Consent_Gate for every matching person and records nothing: no receipt, no audit row,
// no draft. Eligible and excluded are disjoint, and every excluded person carries one reason.
import type { WorkspaceContext } from "../../platform/clock/index.ts";
import { audienceReader } from "./audience.ts";
import type { Tag } from "../capture/index.ts";
import type { DealStage } from "../pipeline/board.ts";
import type { Channel, ConsentPurpose } from "./types.ts";

/** A person as other zones may see them: id and display name only. */
export interface PersonRef {
  id: string;
  name: string;
}

export const EXCLUSION_REASONS = ["no_basis", "withdrawn", "minor", "no_channel", "clear_no"] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export interface AudienceFilter {
  purpose: ConsentPurpose;
  channel: Channel;
  eventId?: string;
  tag?: Tag;
  stage?: DealStage;
}

export interface Audience {
  eligible: PersonRef[];
  excluded: { personId: string; reason: ExclusionReason }[];
}

/**
 * Built by ZF in Wave 2 (src/modules/consent/audience.ts): the reader this process wired with configureAudience (the Web
 * on its workspace client, src/modules/consent/audience-pg.ts). Unwired, a call is refused with AudienceNotConfigured.
 */
export async function eligibleAudience(filter: AudienceFilter, ctx: WorkspaceContext): Promise<Audience> {
  return (await audienceReader())(filter, ctx);
}
