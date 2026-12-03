// POST /api/opportunities/[id]/value (CR-02 W2-C5; CR2-R20.4): "Edit deal value" on the person page. Form fields: `value`
// (rupees as typed; empty clears it) and `back` (the person page, /people/<uuid>; /pipeline otherwise). Answers 303 to `back`
// with ?done=value_saved, ?done=value_same or ?error=value_<code> (src/views/people-deal-value.ts). The write is setDealValue
// (src/modules/pipeline/pg-store.ts): the value and one audit row in one transaction; a won or lost deal is not changed.
// UNVERIFIED: Next.js is not installed here; the logic is in src/views/people-deal-value.ts.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { setDealValue } from "../../../../../src/modules/pipeline/pg-store.ts";
import { dealValueAction, dealValueBack } from "../../../../../src/views/people-deal-value.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  let back: unknown;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    back = field("back");
    const client = (await workspaceTx()).client;
    const session = gate.session;
    const result = await dealValueAction(
      {
        save: async (opportunityId, valueMinor) => {
          const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(client, session.workspaceId);
          return setDealValue(client, { workspaceId, clockOffsetDays }, opportunityId, valueMinor, session.memberId);
        },
        onError: (e) => logFailure("/api/opportunities/[id]/value", e),
      },
      id,
      { value: field("value"), back },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/opportunities/[id]/value", e);
    return see(`${dealValueBack(back)}?error=value_unavailable`);
  }
}
