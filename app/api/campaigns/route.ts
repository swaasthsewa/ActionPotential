// POST /api/campaigns (CR-02 W2-H1; CR2-R27.1): the owner saves a campaign: the audience (purpose, channel and an optional
// event, tag and stage) and the template. Nothing is drafted yet. The template must pass the number check with the workspace's
// own identifiers and the injection check; a refusal goes back to /campaigns/new with the owner's input and a fixed ?error= code.
// UNVERIFIED under Next.js; the flow is createCampaignAction in src/views/campaign-actions.ts.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { eventStore, workspaceTx } from "../../../src/web-data.ts";
import { ownIdentifiers } from "../../../src/ops/contracts.ts";
import { createCampaign } from "../../../src/modules/campaigns/pg-store.ts";
import { campaignContext } from "../../../src/views/campaign-deps.ts";
import { createCampaignAction } from "../../../src/views/campaign-actions.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const data = await req.formData();
    const get = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const tx = await workspaceTx();
    const ctx = await campaignContext(gate.session.workspaceId);
    const events = await eventStore();
    const location = await createCampaignAction(
      {
        ownIdentifiers,
        eventExists: async (ws, id) => (await events.get(ws, id)) !== null,
        create: (c, actor, campaign) => createCampaign(tx.client, c, actor, campaign),
      },
      gate.session,
      ctx,
      get,
    );
    return see(location);
  } catch (e) {
    logFailure("/api/campaigns", e);
    return see("/campaigns/new?error=unavailable");
  }
}
