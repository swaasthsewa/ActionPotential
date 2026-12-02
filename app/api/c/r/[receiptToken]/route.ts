// POST /api/c/r/[receiptToken] (task 15.3, CR1-R41.2): withdraw one receipt (receiptId), one purpose or everything. UNVERIFIED: Next.js and Postgres are not available here.
// Public: the token is the only credential. The withdrawal is recorded in this request; the redirect shows the confirmation.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite } from "../../../../../src/auth-server.ts";
import { publicDeps } from "../../../../../src/web-data.ts";
import { withdrawAction } from "../../../../../src/views/public-consent.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function POST(req: Request, ctx: { params: Promise<{ receiptToken: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const { receiptToken } = await ctx.params;
  try {
    const data = await req.formData();
    const which = data.get("which");
    // "Withdraw this purpose" (OD-B = A) also posts receiptId, which limits the withdrawal to that receipt of this link.
    const receiptId = data.get("receiptId");
    const result = await withdrawAction(
      (await publicDeps()).receipt,
      receiptToken,
      typeof which === "string" ? which : "",
      typeof receiptId === "string" && receiptId !== "" ? receiptId : undefined,
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/c/r", e);
    return see(`/c/r/${encodeURIComponent(receiptToken)}?error=failed`);
  }
}
