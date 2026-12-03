// The Approval desk's campaign filter (CR-02 W2-H2; CR2-R27.3). Built here by ZH; the desk (app/approvals/**, ZB's) reads
// `?campaign=<id>` with deskCampaignFilter and adds DESK_CAMPAIGN_CONDITION to its list query (the request to ZB in ZH's
// report). An id that is not a campaign of this workspace (forced RLS hides any other) shows the whole desk, with nothing echoed.
import { withWorkspace, type TxClient } from "../../platform/tenancy/index.ts";
import { isUuid } from "./index.ts";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => ((r as { rows?: Row[] })?.rows ?? []) as Row[];

export interface DeskCampaign {
  id: string;
  name: string;
  /** The campaign's own page. */
  href: string;
  /** The status line above the filtered desk. */
  notice: string;
  /** The link back to every draft. */
  clear: { label: string; href: string };
}

/** The first `?campaign=` value when it is a UUID, lower-cased; otherwise null (no filter). */
export function deskCampaignParam(raw: string | string[] | undefined): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return isUuid(v) ? v.toLowerCase() : null;
}

/**
 * The SQL condition the desk adds to its list query, with the campaign id (or null for every draft) as parameter `$n`:
 * `AND ($n::uuid IS NULL OR d.campaign_id = $n::uuid)`.
 */
export const deskCampaignCondition = (n: number): string => `AND ($${n}::uuid IS NULL OR d.campaign_id = $${n}::uuid)`;

export const deskCampaignNotice = (name: string): string => `Showing only the drafts of the campaign ${name}.`;

/** The campaign the desk is filtered by, or null for the whole desk. Reads one row, inside the workspace. */
export async function deskCampaignFilter(client: TxClient, ws: string, raw: string | string[] | undefined): Promise<DeskCampaign | null> {
  const id = deskCampaignParam(raw);
  if (!id) return null;
  const row = await withWorkspace(client, ws, async (tx) => rowsOf(await tx.query("SELECT id, name FROM campaigns WHERE workspace_id = $1::uuid AND id = $2::uuid", [ws, id]))[0]);
  if (!row) return null;
  const name = String(row.name);
  return { id, name, href: `/campaigns/${id}`, notice: deskCampaignNotice(name), clear: { label: "Show every draft", href: "/approvals" } };
}

/** The desk link of a campaign's drafts. */
export const deskHref = (campaignId: string): string => `/approvals?campaign=${encodeURIComponent(campaignId)}`;
