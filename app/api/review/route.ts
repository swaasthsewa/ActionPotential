// POST /api/review (task 17.4, AC-R7.2, AC-R7.3): confirm, edit, reject or merge one Review_Queue item, or accept all
// high-confidence Facts of one Import. UNVERIFIED: Next.js is not installed here; the logic is in src/views/review.ts and the
// writes (with their audit rows) in src/views/review-actions-store.ts.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { dataPool } from "../../../src/web-data.ts";
import { createPgTx } from "../../../src/platform/tenancy/pg-tx.ts";
import { loadWorkspaceContext } from "../../../src/modules/scheduler-jobs/pg-store.ts";
import { createPgReviewActionStore } from "../../../src/views/review-actions-store.ts";
import { reviewAction } from "../../../src/views/review.ts";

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
    const client = createPgTx(await dataPool()).client;
    const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(client, gate.session.workspaceId);
    const result = await reviewAction(
      { store: createPgReviewActionStore(client), ctx: { workspaceId, clockOffsetDays }, memberId: gate.session.memberId, onError: (e) => logFailure("/api/review", e) },
      { action: field("action"), itemId: field("itemId"), proposalId: field("proposalId"), importId: field("importId"), value: field("value") },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/review", e);
    return see("/review?error=unavailable");
  }
}
