// POST /api/events/[id]/cards/[batchId]/confirm (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; AC-R4.2a, AC-R4.8): the member
// confirms the batch's estimated AI cost. Form field: cardGiven ("yes" only when "These people gave me their cards for a
// follow-up" is ticked; it is unchecked by default). No card is read before this. A sample batch (the demo copy's "Upload 12
// sample cards") gets its photos now. Answers 303 to the batch page (?done=confirmed) or JSON for the upload island.
import { logFailure } from "../../../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { confirmCardBatch } from "../../../../../../../src/modules/cards/batch-pg.ts";
import { batchPath, cardsPath } from "../../../../../../../src/views/event-cards.ts";
import { done, json, refuse, see, wantsJson } from "../../../../../../../src/views/event-cards-http.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ id: string; batchId: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return wantsJson(req) ? json(401, { ok: false, code: "signed_out", message: "You are signed out. Sign in again and confirm the batch again." }) : see(gate.redirect);
  const { id, batchId } = await params;
  if (!UUID.test(id)) return see("/events");
  if (!UUID.test(batchId)) return refuse(req, cardsPath(id), "not_found", 404);
  const page = batchPath(id, batchId);
  try {
    const data = await req.formData();
    const cardGiven = data.get("cardGiven") === "yes";
    const tx = await workspaceTx();
    const ctx = await loadWorkspaceContext(tx.client, gate.session.workspaceId);
    const r = await confirmCardBatch(tx.client, ctx, gate.session.memberId, id, batchId, cardGiven);
    if (r === "not_found") return refuse(req, cardsPath(id), "not_found", 404);
    // A second confirm (a double click, or the island after the page) changes nothing and answers as the first did.
    return done(req, page, "confirmed");
  } catch (e) {
    logFailure("/api/events/[id]/cards/[batchId]/confirm", e);
    return refuse(req, page, "failed", 503);
  }
}
