// POST /api/exports/[kind] (CR-02 W2-H3; CR2-R28.1, CR2-P10): the owner downloads people, pipeline or audience as CSV (UTF-8
// with a byte order mark, RFC 4180 quoting, formula cells prefixed with a single quote). For audience, form field campaign
// (a campaign's audience, counted again now) or the filter fields of /campaigns/new. Each export writes one audit row with its
// kind and row count only. Staff are refused before anything is read. UNVERIFIED under Next.js; the flow is exportAction.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../src/web-data.ts";
import { getCampaign } from "../../../../src/modules/campaigns/pg-store.ts";
import { campaignContext, exportDeps } from "../../../../src/views/campaign-deps.ts";
import { exportAction } from "../../../../src/views/campaign-actions.ts";
import { csvHeaders } from "../../../../src/views/exports.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ kind: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { kind } = await params;
  try {
    const data = await req.formData();
    const get = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const tx = await workspaceTx();
    const deps = await exportDeps(await campaignContext(gate.session.workspaceId));
    const answer = await exportAction(
      { ...deps, campaignSpec: async (ws, id) => (await getCampaign(tx.client, ws, id)) ?? null },
      gate.session,
      kind,
      get,
    );
    if ("file" in answer) return new Response(answer.file.body, { status: 200, headers: csvHeaders(answer.file.filename) });
    if ("location" in answer) return see(answer.location);
    return new Response(answer.text, { status: answer.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (e) {
    logFailure("/api/exports/[kind]", e);
    return see("/campaigns?error=export_failed");
  }
}
