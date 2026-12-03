// Go live checks (CR-02 task W2-J5; CR2-R30.1, CR2-R30.2; design "Go live"). Pure: the facts come from the Web's workspace
// store (src/ops/own-workspace-pg.ts, for /admin and the goLiveStatus contract) or from ops_go_live_facts() through the ops pool
// (src/ops/pg-store.ts, for /ops Workspaces). Both read the same rule here, and ops_set_live (migration 0040) refuses Go live
// on the same blocking checks, so the button and the database agree.
//   grievance_contact  blocking: the workspace's grievance contact (Admin, Workspace tab) is set.
//   plan               blocking: a plan is in use (workspace_plans). Any published plan counts, the Demo plan included.
//   owner_mfa          not available yet: workspace owners sign in with a password only in this release, so there is no
//                      second step to check. The check says so and does not block (OWNER_MFA_AVAILABLE).
//   domain             only when the plan needs one. No plan records a domain (plan features are free text, plan_limits has
//                      no such key), so no plan needs one today and the check does not block.
import type { GoLiveCheckId, GoLiveStatus } from "./contracts.ts";

/** What the checks need about one workspace. Nothing about a person: whether a contact is set, never the contact. */
export interface GoLiveFacts {
  sandbox: boolean;
  /** A demo copy: it always stays in Sandbox_Mode. */
  demo: boolean;
  /** ISO time the workspace went live, or null. */
  liveSince: string | null;
  grievanceContactSet: boolean;
  /** The plan code in use, or null for none. */
  planCode: string | null;
}

/** Owners have no second sign-in step in this release (src/platform/auth: password only). */
export const OWNER_MFA_AVAILABLE = false;

/** Whether the plan needs the workspace's own domain. Nothing records it, so no plan does. */
export function planNeedsDomain(_planCode: string | null): boolean {
  return false;
}

export const GO_LIVE_CHECK_LABELS: Readonly<Record<GoLiveCheckId, string>> = {
  grievance_contact: "Grievance contact",
  plan: "Plan",
  owner_mfa: "Owner sign-in second step",
  domain: "Own domain",
};

export const GO_LIVE_WORDS = {
  grievance_set: "A grievance contact is set.",
  grievance_missing: "No grievance contact yet. The owner adds one on the Workspace tab of Admin.",
  plan_set: (code: string) => `A plan is in use (${code}).`,
  plan_missing: "No plan is in use yet. An operator assigns one on the Workspaces tab of the operator console.",
  mfa_not_available: "Not available yet. Owners sign in with a password only in this release, so this check does not block going live.",
  domain_not_required: "Not required. No plan on this site needs its own domain.",
  domain_required: "This plan needs its own domain, and none is recorded yet.",
} as const;

/** The four checks in the contract's order; `ok` false means the check blocks Go live. */
export function goLiveChecks(f: GoLiveFacts): GoLiveStatus {
  const needsDomain = planNeedsDomain(f.planCode);
  const checks: GoLiveStatus["checks"] = [
    { id: "grievance_contact", ok: f.grievanceContactSet, words: f.grievanceContactSet ? GO_LIVE_WORDS.grievance_set : GO_LIVE_WORDS.grievance_missing },
    { id: "plan", ok: f.planCode !== null, words: f.planCode !== null ? GO_LIVE_WORDS.plan_set(f.planCode) : GO_LIVE_WORDS.plan_missing },
    // Not blocking until owners have a second step: there is nothing to check.
    { id: "owner_mfa", ok: !OWNER_MFA_AVAILABLE, words: GO_LIVE_WORDS.mfa_not_available },
    { id: "domain", ok: !needsDomain, words: needsDomain ? GO_LIVE_WORDS.domain_required : GO_LIVE_WORDS.domain_not_required },
  ];
  const live = !f.sandbox && !f.demo;
  return { live, liveSince: live ? f.liveSince : null, checks };
}

/** The short status of one check, with its tone: open checks block; the two that cannot be checked yet say why. */
export function checkPill(c: GoLiveStatus["checks"][number]): { text: string; tone: "leaf" | "coral" | "glass" } {
  if (!c.ok) return { text: "Open", tone: "coral" };
  if (c.id === "owner_mfa" && !OWNER_MFA_AVAILABLE) return { text: "Not available yet", tone: "glass" };
  if (c.id === "domain" && c.words === GO_LIVE_WORDS.domain_not_required) return { text: "Not required", tone: "glass" };
  return { text: "Met", tone: "leaf" };
}

/** Checks that still block Go live. */
export const openChecks = (s: GoLiveStatus): GoLiveStatus["checks"] => s.checks.filter((c) => !c.ok);

/** Whether an operator may Go live now: in Sandbox_Mode, not a demo copy, and every check passes. */
export const canGoLive = (f: GoLiveFacts): boolean => f.sandbox && !f.demo && openChecks(goLiveChecks(f)).length === 0;

/** The most characters an operator's reason may have (go_live_events.reason, migration 0040). */
export const GO_LIVE_REASON_MAX = 500;
