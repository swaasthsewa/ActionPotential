// POST /api/revival/revive (task 23.5). UNVERIFIED: Next.js is not installed here; the logic is in src/views/revival.ts.
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { reviveDeps } from "../../../../src/web-data.ts";
import { reviveAction, REVIVE_ERRORS } from "../../../../src/views/revival.ts";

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
    const result = await reviveAction(await reviveDeps(gate.session.workspaceId), {
      opportunityId: field("opportunityId"),
      channel: field("channel"),
      reasonNow: field("reasonNow"),
    });
    return see(result.location);
  } catch {
    return see(`/revival?error=${encodeURIComponent(REVIVE_ERRORS.unavailable)}`);
  }
}
