// POST /api/revival/revive (task 23.5; CR-01 task 28.3, CR1-R36.4: the why-now reason and the channel go to the engine). UNVERIFIED: Next.js is not installed here; the logic is in src/views/revival.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { reviveDeps } from "../../../../src/web-data.ts";
import { reviveAction } from "../../../../src/views/revival.ts";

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
    const result = await reviveAction(await reviveDeps(gate.session.workspaceId, gate.session.memberId), {
      opportunityId: field("opportunityId"),
      channel: field("channel"),
      reasonNow: field("reasonNow"),
      // CR1-R36.3: the why-now chip chosen, and the reason text the page was drawn with (so a chip works without script).
      chip: field("chip"),
      reasonDefault: field("reasonDefault"),
    });
    return see(result.location);
  } catch (e) {
    logFailure("/api/revival/revive", e);
    return see("/revival?error=unavailable");
  }
}
