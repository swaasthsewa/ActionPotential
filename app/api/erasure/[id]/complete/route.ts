// POST /api/erasure/[id]/complete (CR1-R42.4): "Complete erasure" on Today. Owner session only. UNVERIFIED: Next.js is not
// installed here; the logic is completeErasureAction in src/views/erasure.ts and the ErasureService in src/modules/erasure.
// One transaction: erase_person (with its masked audit row), one `erased` event per receipt, completed_at and completed_by on
// the request with its own audit row, then a new signed checkpoint. Answers 303 to /?erasure=completed or /?error=<code>
// (ERASURE_RESULTS in src/views/erasure.ts).
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { erasureService, workspaceClient } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { completeErasureAction } from "../../../../../src/views/erasure.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  const session = gate.session;
  if (session.role !== "owner") return see("/?error=erasure_owner_only");
  try {
    const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(await workspaceClient(), session.workspaceId);
    const r = await completeErasureAction({ workspaceId, clockOffsetDays, role: session.role }, session.memberId, id, await erasureService());
    return see(r.location);
  } catch (e) {
    logFailure("/api/erasure/[id]/complete", e);
    return see("/?error=erasure_failed");
  }
}
