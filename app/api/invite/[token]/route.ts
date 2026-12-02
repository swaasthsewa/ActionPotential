// POST /api/invite/[token] (CR-01 task 52.2, original task 38; AC-R1.4a, AC-R1.5): accepts an invite. mode=signup creates the
// account for the invited email and joins; mode=signin checks the password of an existing account and joins. Either way the
// person is then signed in and sent to Today. UNVERIFIED: Next.js is not installed here; the logic is handleInviteAccept in
// src/views/invite-accept.ts. A public token route: the edge guard limits it per address and per token (PUBLIC_PREFIXES),
// and the sign-up and sign-in limiters of /api/auth/* apply as well. Refusals answer the invite page with a fixed ?error=.
import { crossSite, requestIp, toResponse } from "../../../../src/auth-server.ts";
import { inviteAcceptDeps } from "../../../../src/web-data.ts";
import { createLogger } from "../../../../src/platform/log/index.ts";
import { handleInviteAccept, invitePagePath } from "../../../../src/views/invite-accept.ts";
import { logFailure } from "../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const { token } = await params;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const mode = field("mode") === "signin" ? "signin" : "signup";
    const log = createLogger((line) => console.log(line));
    const deps = { ...(await inviteAcceptDeps(mode)), log: (message: string, fields: Record<string, string>) => log.log("error", message, fields) };
    return toResponse(await handleInviteAccept(deps, { token, form: { mode: field("mode"), password: field("password") }, ip: requestIp(req) }));
  } catch (e) {
    logFailure("/api/invite/[token]", e);
    return toResponse({ status: 303, location: `${invitePagePath(token)}?error=server` });
  }
}
