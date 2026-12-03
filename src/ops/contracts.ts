// Contract: the workspace's own identifiers and its Go live status (CR2-R2.5, CR2-R30). Implemented by zone ZJ; used by ZB
// (the number check) and ZA. Until W2-J6 ships, ownIdentifiers answers empty lists, so W1-B2 can ship first; that answer is
// the stub's only behaviour that does not throw.
import { NotBuilt } from "../platform/contracts.ts";

export interface OwnIdentifiers {
  /** E.164 phone numbers of the business. */
  phones: string[];
  /** Lower-case email addresses of the business. */
  emails: string[];
  gstins: string[];
  skus: string[];
}

export async function ownIdentifiers(_workspaceId: string): Promise<OwnIdentifiers> {
  return { phones: [], emails: [], gstins: [], skus: [] };
}

export const GO_LIVE_CHECKS = ["grievance_contact", "plan", "owner_mfa", "domain"] as const;
export type GoLiveCheckId = (typeof GO_LIVE_CHECKS)[number];

export interface GoLiveStatus {
  live: boolean;
  /** Set when live: the date the workspace left Sandbox_Mode. */
  liveSince: string | null;
  checks: { id: GoLiveCheckId; ok: boolean; words: string }[];
}

export async function goLiveStatus(_workspaceId: string): Promise<GoLiveStatus> {
  throw new NotBuilt("goLiveStatus", "ZJ");
}
