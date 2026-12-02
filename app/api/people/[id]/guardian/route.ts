// POST /api/people/[id]/guardian (CR-01 task 44.1; AC-R12.9, AC-R38.3): a member makes a Guardian_Request for a person marked as
// under 18, from the guardian's phone or email. The App sends nothing: the person page then shows the link to copy and hand
// over. Answers are 303 redirects to the person page with fixed codes (?guardian=created or ?guardian_error=<code>).
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { masterKey, workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { createPgGuardianStore } from "../../../../../src/modules/guardian/pg-store.ts";
import { createGuardianAction } from "../../../../../src/views/guardian.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  const page = `/people/${encodeURIComponent(id)}`;
  try {
    const data = await req.formData();
    const tx = await workspaceTx();
    const store = createPgGuardianStore(tx.client, { masterKey: masterKey() });
    const r = await tx.runner.run(gate.session.workspaceId, () =>
      createGuardianAction({ store, ctx: (ws) => loadWorkspaceContext(tx.client, ws) }, gate.session, id, data.get("guardian_contact")),
    );
    return see(r.location);
  } catch (e) {
    logFailure("/api/people/[id]/guardian", e);
    return see(`${page}?guardian_error=unavailable#guardian`);
  }
}
