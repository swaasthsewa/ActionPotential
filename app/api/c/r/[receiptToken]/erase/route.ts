// POST /api/c/r/[receiptToken]/erase (CR1-R42.3, CR1-R42.4, OD-K = A): "Erase my personal details" on the receipt page.
// UNVERIFIED: Next.js is not installed here; the logic is receiptEraseAction in src/views/erasure.ts.
// Public and same-site only; the token is the only credential and the middleware rate limits the path (prefix /api/c/r/).
// In a live demo copy the owner erasure runs at once: 303 to /c/r/<token>?erased=1. Otherwise one open erasure request is
// recorded with its audit row: 303 to /c/r/<token>?erasure_requested=1&due=YYYY-MM-DD. On failure: ?error=erase.
import { logFailure } from "../../../../../../src/web-log.ts";
import { crossSite } from "../../../../../../src/auth-server.ts";
import { receiptErasureDeps } from "../../../../../../src/web-data.ts";
import { receiptEraseAction } from "../../../../../../src/views/erasure.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function POST(req: Request, ctx: { params: Promise<{ receiptToken: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const { receiptToken } = await ctx.params;
  try {
    return see((await receiptEraseAction(await receiptErasureDeps(), receiptToken)).location);
  } catch (e) {
    logFailure("/api/c/r/erase", e);
    return see(`/c/r/${encodeURIComponent(receiptToken)}?error=erase`);
  }
}
