// POST /api/admin/members (CR-01 task 52.2; CR1-R51.2, CR1-R51.3): the owner's "Make owner", "Make staff" and "Remove" on the
// Members and roles tab of /admin. UNVERIFIED: Next.js is not installed here; the logic is memberAction in
// src/views/admin-members.ts and the store in src/views/admin-members-store.ts (one transaction with its audit row; the last
// owner is kept by the store and by the members_keep_an_owner trigger). Answers 303 to /admin?tab=members&done= or &error=.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { membersStore } from "../../../../src/web-data.ts";
import { MEMBERS_TAB_HREF, memberAction } from "../../../../src/views/admin-members.ts";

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
    return see(await memberAction(await membersStore(), gate.session, { action: field("action"), memberId: field("memberId"), role: field("role") }));
  } catch (e) {
    logFailure("/api/admin/members", e);
    return see(`${MEMBERS_TAB_HREF}&error=unavailable`);
  }
}
