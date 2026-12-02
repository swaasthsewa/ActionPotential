// GET /api/c/r/[receiptToken]/export (CR1-R42.2): "Download my data (JSON)" on the receipt page. UNVERIFIED: Next.js is not
// installed here; the logic is receiptExportAction in src/views/erasure.ts.
// Public: the token is the only credential, and the middleware rate limits this path like the receipt page (prefix /api/c/r/).
// The file holds only what that link's receipts record (N-07): their public fields (no salts), the values their salted hashes
// prove, their ledger events, the ledger head and latest checkpoint, and where to ask for a full copy. Facts, interactions,
// drafts, other identities, other people and member ids stay out; they are in the owner's export.
import { logFailure } from "../../../../../../src/web-log.ts";
import { receiptErasureDeps } from "../../../../../../src/web-data.ts";
import { receiptExportAction } from "../../../../../../src/views/erasure.ts";

export const dynamic = "force-dynamic";

const text = (status: number, body: string): Response =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function GET(_req: Request, ctx: { params: Promise<{ receiptToken: string }> }): Promise<Response> {
  const { receiptToken } = await ctx.params;
  try {
    const r = await receiptExportAction(await receiptErasureDeps(), receiptToken);
    if (!r.ok) return text(r.status, r.message);
    return new Response(r.body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${r.filename}"`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    logFailure("/api/c/r/export", e);
    return text(503, "Your data could not be prepared right now. Nothing was changed. Try again in a moment.");
  }
}
