// POST /api/c/e/[eventToken] (task 15.2): the Visitor_Form submit. UNVERIFIED: Next.js and Postgres are not available here.
// Public: the token is the only credential. On success the visitor lands on their receipt at once; a rejected submit stores nothing.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite } from "../../../../../src/auth-server.ts";
import { publicDeps } from "../../../../../src/web-data.ts";
import { submitVisitor } from "../../../../../src/views/public-consent.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function POST(req: Request, ctx: { params: Promise<{ eventToken: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const { eventToken } = await ctx.params;
  const here = `/c/e/${encodeURIComponent(eventToken)}`;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const result = await submitVisitor((await publicDeps()).visitor, eventToken, {
      name: field("name"),
      phone: field("phone"),
      email: field("email"),
      organisation: field("organisation"),
      website: field("website"),
      powChallenge: field("pow_challenge"),
      powNonce: field("pow_nonce"),
      ticked: data.getAll("ticked").filter((v): v is string => typeof v === "string"),
    });
    if (result.ok) return see(`/c/r/${encodeURIComponent(result.receiptToken)}?new=1`);
    return see(`${here}?error=${encodeURIComponent(result.error)}`);
  } catch (e) {
    logFailure("/api/c/e", e);
    return see(`${here}?error=${encodeURIComponent("The form could not be sent right now. Try again.")}`);
  }
}
