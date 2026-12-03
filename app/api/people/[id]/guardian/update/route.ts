// POST /api/people/[id]/guardian/update (CR-02 task W2-F3; CR2-R25.1, CR2-R25.2, CR2-P5; decision D4 = A): a member drafts an
// admissions update to the confirmed guardian of a person marked as under 18. composeDraft (origin guardian) runs the
// Consent_Gate, which allows admissions_updates only under the guardian's own receipt, and the draft is addressed to the
// guardian's contact; the App sends nothing. Answers are 303 redirects to the person page with a fixed ?guardian_update= code.
// Logic: src/views/guardian.ts guardianUpdateAction.
import { logFailure } from "../../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../../src/auth-server.ts";
import { masterKey, workspaceTx } from "../../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { createPgGuardianStore } from "../../../../../../src/modules/guardian/pg-store.ts";
import { createPgDraftStore } from "../../../../../../src/modules/drafts/pg-store.ts";
import { composeDraft } from "../../../../../../src/modules/drafts/contracts.ts";
import { guardianUpdateAction } from "../../../../../../src/views/guardian.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  const page = `/people/${encodeURIComponent(id)}`;
  try {
    const tx = await workspaceTx();
    const r = await guardianUpdateAction(
      {
        store: createPgGuardianStore(tx.client, { masterKey: masterKey() }),
        ctx: (ws) => loadWorkspaceContext(tx.client, ws),
        compose: { draft: composeDraft, failed: (e) => logFailure("/api/people/[id]/guardian/update draft", e) },
        existing: (ws, personId) => createPgDraftStore(tx.client).forPerson(ws, personId),
      },
      gate.session,
      id,
    );
    return see(r.location);
  } catch (e) {
    logFailure("/api/people/[id]/guardian/update", e);
    return see(`${page}?guardian_update=unavailable#guardian`);
  }
}
