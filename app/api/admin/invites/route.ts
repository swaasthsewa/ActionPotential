// POST /api/admin/invites (CR-01 task 52.2, original task 38; AC-R1.4a, AC-R1.4b, CR1-R51.3): the owner creates an invite link
// for an email and a role, or revokes an open invite. UNVERIFIED: Next.js is not installed here; the logic is inviteAction in
// src/views/admin-members.ts. Only the token's SHA-256 hash is stored. The new token goes back once, in the fragment of the
// 303 to the Members tab (#invite=...), which the browser keeps but never sends to a server; the App sends nothing itself.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { membersStore } from "../../../../src/web-data.ts";
import { MEMBERS_TAB_HREF, inviteAction } from "../../../../src/views/admin-members.ts";
import { newToken } from "../../../../src/platform/security/tokens.ts";
import { isLimitRefused } from "../../../../src/platform/limits/enforce.ts";
import { limitErrorCode } from "../../../../src/views/limit-notices.ts";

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
    const location = await inviteAction(
      await membersStore(),
      gate.session,
      { action: field("action"), email: field("email"), role: field("role"), inviteId: field("inviteId") },
      newToken,
    );
    return see(location);
  } catch (e) {
    // CR1-R56.5: the plan's hard members limit refused the invite inside the store's transaction; nothing was written.
    if (isLimitRefused(e)) return see(`${MEMBERS_TAB_HREF}&error=${limitErrorCode(e.key)}`);
    logFailure("/api/admin/invites", e);
    return see(`${MEMBERS_TAB_HREF}&error=unavailable`);
  }
}
