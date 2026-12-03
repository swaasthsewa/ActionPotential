// POST /api/auth/reset/issue: an owner's "Make a reset link" for a member on /admin Members (CR-02 task W2-A6; CR2-R18.2,
// CR2-R18.3). UNVERIFIED: Next.js is not installed here; the logic is handleIssueMemberReset in src/platform/auth/reset.ts.
// Refuses another site's post, then needs a session; the SQL (auth_issue_member_reset) reads the issuer again from the
// session's own hash and writes the member.reset_link audit row. Answers 303 to the Members tab, with the new token only in
// the URL fragment (#reset=), which the browser keeps to itself; the tab's copy island shows it once.
import { crossSite, issueMemberResetDeps, requireSession, sessionTokenHash } from "../../../../../src/auth-server.ts";
import { handleIssueMemberReset, MEMBERS_TAB } from "../../../../../src/platform/auth/reset.ts";
import { logFailure } from "../../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const sessionHash = await sessionTokenHash();
    if (!sessionHash) return see("/signin");
    const memberId = (await req.formData()).get("memberId");
    return see(await handleIssueMemberReset(await issueMemberResetDeps(), gate.session, sessionHash, { memberId: typeof memberId === "string" ? memberId : undefined }));
  } catch (e) {
    logFailure("/api/auth/reset/issue", e);
    return see(`${MEMBERS_TAB}&error=unavailable`);
  }
}
