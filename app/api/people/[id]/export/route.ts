// GET /api/people/[id]/export (original task 35.2; AC-R12.7, AC-R40.8): the owner downloads one person's data and receipts as
// JSON. Owner session only; staff get 403 with the reason. UNVERIFIED: Next.js is not installed here; the logic is
// ownerExportAction in src/views/erasure.ts. The printable page model of the same data is src/views/person-export.ts.
import { logFailure } from "../../../../../src/web-log.ts";
import { requireSession } from "../../../../../src/auth-server.ts";
import { erasureService, workspaceClient } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { ownerExportAction } from "../../../../../src/views/erasure.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
const text = (status: number, body: string): Response => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  const session = gate.session;
  try {
    const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(await workspaceClient(), session.workspaceId);
    const r = await ownerExportAction({ workspaceId, clockOffsetDays, role: session.role }, id, await erasureService());
    if (!r.ok) return text(r.status, r.message);
    return new Response(r.body, {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${r.filename}"`, "Cache-Control": "no-store" },
    });
  } catch (e) {
    logFailure("/api/people/[id]/export", e);
    return text(503, "The export could not be prepared right now. Nothing was changed. Try again in a moment.");
  }
}
