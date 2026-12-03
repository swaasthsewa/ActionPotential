// Contract: the workspace's own identifiers and its Go live status (CR2-R2.5, CR2-R30). Implemented by zone ZJ; used by ZB
// (the number check) and ZA. Built in W2-J5 and W2-J6: both read through the store a process wires with configureOwnWorkspace
// (src/ops/workspace-reads.ts), a workspace-scoped ap_app store (src/ops/own-workspace-pg.ts), never the ops pool. Unwired, a
// call is refused with OwnWorkspaceNotConfigured. The checks are goLiveChecks in src/ops/go-live.ts.
import { goLiveChecks } from "./go-live.ts";
import { ownWorkspaceReads } from "./workspace-reads.ts";

export interface OwnIdentifiers {
  /** E.164 phone numbers of the business. */
  phones: string[];
  /** Lower-case email addresses of the business. */
  emails: string[];
  gstins: string[];
  skus: string[];
}

export async function ownIdentifiers(workspaceId: string): Promise<OwnIdentifiers> {
  return (await ownWorkspaceReads()).ownIdentifiers(workspaceId);
}

export const GO_LIVE_CHECKS = ["grievance_contact", "plan", "owner_mfa", "domain"] as const;
export type GoLiveCheckId = (typeof GO_LIVE_CHECKS)[number];

export interface GoLiveStatus {
  live: boolean;
  /** Set when live: the date the workspace left Sandbox_Mode. */
  liveSince: string | null;
  checks: { id: GoLiveCheckId; ok: boolean; words: string }[];
}

export async function goLiveStatus(workspaceId: string): Promise<GoLiveStatus> {
  const facts = await (await ownWorkspaceReads()).goLiveFacts(workspaceId);
  if (!facts) throw new Error("the workspace could not be read");
  return goLiveChecks(facts);
}
