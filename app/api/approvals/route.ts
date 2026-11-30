// POST /api/approvals (task 16.5): approve, edit, skip or hand over one Draft. UNVERIFIED: Next.js is not installed here; the logic is in src/views/approvals.ts.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { approvalDeps } from "../../../src/web-data.ts";
import { approvalAction } from "../../../src/views/approvals.ts";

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
    const result = await approvalAction(await approvalDeps(gate.session), {
      action: field("action"),
      draftId: field("draftId"),
      body: field("body"),
      subject: field("subject"),
    });
    return see(result.location);
  } catch (e) {
    logFailure("/api/approvals", e);
    return see("/approvals?error=unavailable");
  }
}
