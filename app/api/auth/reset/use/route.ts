// POST /api/auth/reset/use: sets a new password from a reset link (CR-02 task W2-A6; CR2-R18.3). UNVERIFIED: Next.js is not
// installed here; the logic is handleResetUse in src/platform/auth/reset.ts. The token comes in the form body, never in this
// route's URL. Success clears this browser's session cookie and answers /signin?notice=password_reset; every session of the
// account is ended in SQL (auth_use_password_reset, migration 0043).
import { crossSite, requestIp, resetUseDeps, toResponse } from "../../../../../src/auth-server.ts";
import { handleResetUse, isResetToken, RESET_PATH } from "../../../../../src/platform/auth/reset.ts";
import { logFailure } from "../../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  let token: string | undefined;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    token = field("token");
    return toResponse(await handleResetUse(await resetUseDeps(), { form: { token, password: field("password") }, ip: requestIp(req) }));
  } catch (e) {
    logFailure("/api/auth/reset/use", e);
    return toResponse({ status: 303, location: isResetToken(token) ? `${RESET_PATH}${token}?error=server` : "/reset/request?error=server" });
  }
}
