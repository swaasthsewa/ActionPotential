// POST /api/events/[id]/cards (CR-02 task W2-E6; CR2-R22.1; AC-R4.1, AC-R4.2a, AC-R4.2b): a member starts a card batch for an
// event. Form field: count (1 to 200). The batch is stored with its estimated AI cost (src/modules/cards/batch-site.ts: the
// site's read mode, the configured rates and the card purposes' token budgets) and is not confirmed: nothing is read yet.
// Answers 303 to the batch page, where the estimate waits for a confirm, or JSON for the upload island (event-cards-http.ts).
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { now } from "../../../../../src/platform/clock/index.ts";
import { batchEstimate, parseCardCount } from "../../../../../src/modules/cards/batch.ts";
import { siteEstimateBasis } from "../../../../../src/modules/cards/batch-site.ts";
import { createCardBatch } from "../../../../../src/modules/cards/batch-pg.ts";
import { batchPath, cardsPath } from "../../../../../src/views/event-cards.ts";
import { done, json, refuse, see, wantsJson } from "../../../../../src/views/event-cards-http.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return wantsJson(req) ? json(401, { ok: false, code: "signed_out", message: "You are signed out. Sign in again and start the batch again." }) : see(gate.redirect);
  const { id } = await params;
  if (!UUID.test(id)) return see("/events");
  const page = cardsPath(id);
  try {
    const data = await req.formData();
    const count = parseCardCount(data.get("count"));
    if (count === null) return refuse(req, page, "count");
    const tx = await workspaceTx();
    const ctx = await loadWorkspaceContext(tx.client, gate.session.workspaceId);
    const estimate = batchEstimate(count, siteEstimateBasis(now(ctx).toISOString().slice(0, 10)));
    const r = await createCardBatch(tx.client, ctx, gate.session.memberId, { eventId: id, estimate });
    if (!r.ok) return refuse(req, page, r.code === "college_fair" ? "college_fair" : "not_found", r.code === "college_fair" ? 422 : 404);
    return done(req, batchPath(id, r.id), null, { batchId: r.id, estimateMicros: estimate.micros, simulated: estimate.simulated });
  } catch (e) {
    logFailure("/api/events/[id]/cards", e);
    return refuse(req, page, "failed", 503);
  }
}
