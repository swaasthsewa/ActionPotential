// POST /api/captures/[id]/review (CR-02 W1-E5; CR2-R12.5, CR2-P5): the review of a capture kept because no name could be read.
// Members only. Form fields: action ("name" or "remove"), name, and for an adult phone and email. The form logic is
// parseNamelessReview in src/views/card-review.ts; the write is reviewNamelessCapture in src/modules/capture/pg-store.ts (one
// transaction: the photo deleted, the typed details kept for the capture job, the job enqueued, one audit row). A minor's
// review keeps the name only. Answers 303 to the capture page, with a fixed ?error= code on a refusal.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { dataPool } from "../../../../../src/web-data.ts";
import { createPgTx } from "../../../../../src/platform/tenancy/pg-tx.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { loadCaptureForReview, reviewNamelessCapture } from "../../../../../src/modules/capture/pg-store.ts";
import { reviewStateOf } from "../../../../../src/modules/capture/review-state.ts";
import { parseNamelessReview, type CardReviewErrorCode } from "../../../../../src/views/card-review.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  if (!UUID.test(id)) return see("/events");
  const page = `/captures/${id}`;
  const back = (code: CardReviewErrorCode) => see(`${page}?error=${code}`);
  try {
    const client = createPgTx(await dataPool()).client;
    const ws = gate.session.workspaceId;
    const capture = await loadCaptureForReview(client, ws, id);
    if (!capture) return see("/events");
    if (capture.reviewedAt !== null || reviewStateOf(capture.fields) !== "no_name") return back("gone");
    const data = await req.formData();
    const parsed = parseNamelessReview(capture.fields.minor === true, (k) => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    });
    if (!parsed.ok) return back(parsed.code);
    const { clockOffsetDays } = await loadWorkspaceContext(client, ws);
    const r = await reviewNamelessCapture(client, { workspaceId: ws, clockOffsetDays }, id, gate.session.memberId, parsed.value);
    return r === "done" ? see(page) : back("gone");
  } catch (e) {
    logFailure("/api/captures/[id]/review", e);
    return back("unavailable");
  }
}
