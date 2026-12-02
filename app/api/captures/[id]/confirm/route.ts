// POST /api/captures/[id]/confirm (task 21.1): save the corrected card fields and delete the photo. Members only.
// UNVERIFIED: Next.js is not installed here; the form logic is parseCardCorrections in src/views/card-review.ts and the write is
// confirmCardReview in src/modules/capture/pg-store.ts (one transaction with its audit row).
// An optional `back` field of exactly `/people/<uuid>` (the card X-ray on the Person page, CR-01 task 26.1) returns there with
// `?card=confirmed`; anything else returns to the capture page. Refusals always go to the capture page, which shows their text.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { dataPool } from "../../../../../src/web-data.ts";
import { createPgTx } from "../../../../../src/platform/tenancy/pg-tx.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { confirmCardReview, loadCaptureForReview } from "../../../../../src/modules/capture/pg-store.ts";
import { parseCardCorrections, type CardReviewErrorCode } from "../../../../../src/views/card-review.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSON_PATH = /^\/people\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
    if (capture.reviewedAt !== null) return back("reviewed");
    if (capture.status !== "done" || !capture.card) return back("gone");
    const data = await req.formData();
    const parsed = parseCardCorrections(capture.card, (k) => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    });
    if (!parsed.ok) return back(parsed.code);
    const { clockOffsetDays } = await loadWorkspaceContext(client, ws);
    const r = await confirmCardReview(client, { workspaceId: ws, clockOffsetDays }, id, gate.session.memberId, parsed.value.fields, parsed.value.changed);
    const to = data.get("back");
    const done = typeof to === "string" && PERSON_PATH.test(to) ? `${to.toLowerCase()}?card=confirmed` : page;
    return r === "done" ? see(done) : back(r);
  } catch (e) {
    logFailure("/api/captures/[id]/confirm", e);
    return back("unavailable");
  }
}
