// POST /api/admin/plan-requests (CR-01 task 65.2; CR1-R59.2, CR1-R51.3): "Request a plan change" on the Plan and usage tab of
// /admin. Refuses another site's post, then needs a session; the logic is planRequestAction in src/views/admin-plan.ts (owner
// only, the plan code and the message checked) and the store in src/views/admin-plan-store.ts (one workspace transaction: the
// plan_requests row and its masked audit row, one open request at a time). Answers 303 to /admin?tab=plan&done= or &error=.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { planUsageStore } from "../../../../src/web-data.ts";
import { PLAN_TAB_HREF, planRequestAction } from "../../../../src/views/admin-plan.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    return see(await planRequestAction(await planUsageStore(), gate.session, { plan: field("plan"), message: field("message") }));
  } catch (e) {
    logFailure("/api/admin/plan-requests", e);
    return see(`${PLAN_TAB_HREF}&error=unavailable`);
  }
}
