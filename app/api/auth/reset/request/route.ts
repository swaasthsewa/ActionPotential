// POST /api/auth/reset/request: "Forgot password" (CR-02 task W2-A6; CR2-R18.1, CR2-R18.4). UNVERIFIED: Next.js is not
// installed here; the logic is handleResetRequest in src/platform/auth/reset.ts. Answers 303 to /reset/request with a fixed
// ?done= or ?error= code; the answer does not depend on whether the address has an account.
import { crossSite, requestIp, resetRequestDeps, toResponse } from "../../../../../src/auth-server.ts";
import { handleResetRequest } from "../../../../../src/platform/auth/reset.ts";
import { logFailure } from "../../../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  try {
    const data = await req.formData();
    const email = data.get("email");
    return toResponse(await handleResetRequest(await resetRequestDeps(), { form: { email: typeof email === "string" ? email : undefined }, ip: requestIp(req) }));
  } catch (e) {
    logFailure("/api/auth/reset/request", e);
    return toResponse({ status: 303, location: "/reset/request?error=server" });
  }
}
