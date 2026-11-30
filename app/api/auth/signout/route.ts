// POST /api/auth/signout (task 11.1). UNVERIFIED: Next.js is not installed here; the logic is in src/platform/auth/handlers.ts.
import { authDeps, crossSite, toResponse } from "../../../../src/auth-server.ts";
import { handleSignOut } from "../../../../src/platform/auth/handlers.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  return toResponse(await handleSignOut(await authDeps("signout"), req.headers.get("cookie")));
}
