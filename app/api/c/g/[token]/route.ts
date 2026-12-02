// POST /api/c/g/[token] (CR-01 task 44.1; AC-R38.4, AC-R38.9): the guardian's confirmation. Public: the token is the only
// credential, and the edge guard limits it per IP and per token like the other public token routes. Every answer is a 303 back
// to the guardian page, which says what happened (fixed ?error= codes only). Logic: src/views/guardian.ts confirmGuardian.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite } from "../../../../../src/auth-server.ts";
import { publicDeps } from "../../../../../src/web-data.ts";
import { confirmGuardian } from "../../../../../src/views/guardian.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const { token } = await ctx.params;
  const here = `/c/g/${encodeURIComponent(token)}`;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const r = await confirmGuardian((await publicDeps()).guardian, token, {
      guardianName: field("guardian_name"),
      relation: field("relation"),
      agree: field("agree"),
      website: field("website"),
    });
    return see(r.location);
  } catch (e) {
    logFailure("/api/c/g", e);
    return see(`${here}?error=unavailable`);
  }
}
