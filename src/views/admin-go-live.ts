// The owner's Go live status on the /admin Workspace tab (CR-02 task W2-J5; CR2-R30.2). Pure and read-only: only an operator
// moves a workspace between Sandbox mode and live (ops_set_live, migration 0040). The checks are goLiveChecks
// (src/ops/go-live.ts), the same rule /ops Workspaces shows and ops_set_live enforces; the facts and the newest change come
// from src/ops/own-workspace-pg.ts.
import { checkPill, GO_LIVE_CHECK_LABELS, goLiveChecks, openChecks, type GoLiveFacts } from "../ops/go-live.ts";
import type { GoLiveCheckId } from "../ops/contracts.ts";
import type { GoLiveEventRecord } from "../ops/own-workspace-pg.ts";
import { zonedDate, zonedDateTime } from "./zoned-time.ts";

export interface OwnerGoLiveView {
  /** "Live" or "Sandbox mode". */
  status: string;
  tone: "leaf" | "sun";
  sentence: string;
  checks: { id: GoLiveCheckId; label: string; pill: { text: string; tone: "leaf" | "coral" | "glass" }; words: string }[];
  /** The newest change by an operator, with its reason, or null. */
  lastChange: string | null;
}

export const GO_LIVE_UNAVAILABLE = "The Go live status could not be read right now. Nothing was changed. Try again in a moment.";

export function ownerGoLiveView(facts: GoLiveFacts, last: GoLiveEventRecord | null, timeZone: string): OwnerGoLiveView {
  const s = goLiveChecks(facts);
  const open = openChecks(s).length;
  let sentence: string;
  if (facts.demo) sentence = "This is a demo copy. It stays in Sandbox mode: AI answers are simulated and labelled Simulated.";
  else if (s.live)
    sentence = s.liveSince
      ? `Live since ${zonedDate(s.liveSince, timeZone)}. AI answers come from the live model where this site has it switched on. Only a site operator can return the workspace to Sandbox mode.`
      : "Live. AI answers come from the live model where this site has it switched on. Only a site operator can return the workspace to Sandbox mode.";
  else
    sentence =
      open === 0
        ? "Sandbox mode: AI answers are simulated and labelled Simulated. Every check below is met, so ask the site operator to take the workspace live."
        : `Sandbox mode: AI answers are simulated and labelled Simulated. A site operator takes the workspace live once the checks below are met. ${open === 1 ? "1 check is" : `${open} checks are`} open.`;
  const lastChange = last
    ? `${last.action === "live" ? "Went live" : "Returned to Sandbox mode"} on ${zonedDateTime(last.at, timeZone)}. Reason given by the operator: ${last.reason}`
    : null;
  return {
    status: s.live ? "Live" : "Sandbox mode",
    tone: s.live ? "leaf" : "sun",
    sentence,
    checks: s.checks.map((c) => ({ id: c.id, label: GO_LIVE_CHECK_LABELS[c.id], pill: checkPill(c), words: c.words })),
    lastChange,
  };
}
