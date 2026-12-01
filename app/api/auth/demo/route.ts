// POST /api/auth/demo (task 25.2, AC-R13.2a, AC-R46.1): one click signs in as a Demo_Persona in a new private Demo_Copy.
// Only when DEMO_ENABLED is on. Each click builds a whole copy, so it has its own per-address limit. Logic in src/modules/demo.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, demoAuthDeps, requestIp } from "../../../../src/auth-server.ts";
import { demoEnabled, demoStore, masterKey } from "../../../../src/web-data.ts";
import { isDemoPersona, signInAsPersona } from "../../../../src/modules/demo/index.ts";
import { sessionCookie } from "../../../../src/platform/auth/session.ts";

export const dynamic = "force-dynamic";

const see = (location: string, cookie?: string): Response => {
  const h = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) h.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: h });
};

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  if (!demoEnabled()) return see("/demo?error=disabled");
  const ip = requestIp(req);
  if (!ip) return new Response("This request has no client address and was not served.", { status: 400 });
  try {
    if (!(await demoAuthDeps()).limiter.hit(`demo:${ip}`).allowed) return see("/demo?error=busy");
    const persona = (await req.formData()).get("persona");
    if (!isDemoPersona(persona)) return see("/demo?error=persona");
    const r = await signInAsPersona(await demoStore(), persona, { masterKey: masterKey() });
    return see(r.location, sessionCookie(r.session.token, r.session.expiresAt));
  } catch (e) {
    logFailure("/api/auth/demo", e);
    return see("/demo?error=failed");
  }
}
