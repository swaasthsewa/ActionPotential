// POST /api/campaigns/[id]/waves (CR-02 W2-H2; CR2-R27.2, CR2-P4): the owner launches the next wave. Form field: wave (the
// number the page offered). One workspace transaction recomputes the audience, makes one waiting draft per eligible person
// through composeDraft (origin campaign) and records every member's eligibility and reason; a second submit of the same wave
// changes nothing (?done=already). Nothing is sent. UNVERIFIED under Next.js; the flow is launchWaveAction and launchWave.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { campaignContext, launchDeps } from "../../../../../src/views/campaign-deps.ts";
import { launchWaveAction } from "../../../../../src/views/campaign-actions.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  if (!UUID.test(id)) return see("/campaigns");
  try {
    const data = await req.formData();
    const get = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    return see(await launchWaveAction(await launchDeps(), gate.session, await campaignContext(gate.session.workspaceId), id.toLowerCase(), get));
  } catch (e) {
    logFailure("/api/campaigns/[id]/waves", e);
    return see(`/campaigns/${id.toLowerCase()}?error=unavailable`);
  }
}
