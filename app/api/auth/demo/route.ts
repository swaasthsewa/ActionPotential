// POST /api/auth/demo (task 25.2, AC-R13.2a, AC-R46.1): one click signs in as a Demo_Persona in a new private Demo_Copy.
// Only when DEMO_ENABLED is on. Each click builds a whole copy, so it has its own per-address limit. Logic in src/modules/demo.
// CR-01 tasks 37.2 and 38.1 (CR1-R24.3, CR1-R25.4, Addendum 16.12): an optional `next` names the page to open in the copy,
// from the fixed allow-list in src/views/demo-next.ts (an unknown value is ignored, so this never redirects elsewhere). With
// `next` and the owner persona, a visitor who is already the owner of a live copy keeps it: no second copy is made.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, demoAuthDeps, requestIp, requireSession } from "../../../../src/auth-server.ts";
import { demoEnabled, demoNextLookups, demoStore, isDemoCopy, masterKey } from "../../../../src/web-data.ts";
import { isDemoPersona, signInAsPersona } from "../../../../src/modules/demo/index.ts";
import { sessionCookie } from "../../../../src/platform/auth/session.ts";
import { parseDemoNext, resolveDemoNext, reusesCopy, TOUR_PERSONA, type DemoNext } from "../../../../src/views/demo-next.ts";

export const dynamic = "force-dynamic";

const see = (location: string, cookie?: string): Response => {
  const h = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) h.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: h });
};

/** The member signed in on this browser, if any. A failed lookup reads as no member, so a new copy is made as before. */
async function currentMember(): Promise<{ role: string; demoCopy: boolean; workspaceId: string } | null> {
  try {
    const gate = await requireSession();
    if (!gate.ok) return null;
    const { role, workspaceId } = gate.session;
    return { role, workspaceId, demoCopy: role === "owner" && (await isDemoCopy(workspaceId)) };
  } catch (e) {
    logFailure("/api/auth/demo session", e);
    return null;
  }
}

/** The page `next` names inside the copy; if the lookup fails the copy still opens, on its usual first page. */
async function nextLocation(next: DemoNext, workspaceId: string, fallback: string): Promise<string> {
  try {
    return await resolveDemoNext(next, await demoNextLookups(workspaceId));
  } catch (e) {
    logFailure("/api/auth/demo next", e);
    return fallback;
  }
}

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  if (!demoEnabled()) return see("/demo?error=disabled");
  const ip = requestIp(req);
  if (!ip) return new Response("This request has no client address and was not served.", { status: 400 });
  try {
    const form = await req.formData();
    const persona = form.get("persona");
    if (!isDemoPersona(persona)) return see("/demo?error=persona");
    const next = parseDemoNext(form.get("next"));
    // Addendum 16.12: the tour and the showcase reuse the visitor's own copy; reusing one is not counted as a sign-in.
    if (next && persona === TOUR_PERSONA) {
      const member = await currentMember();
      if (member && reusesCopy({ persona, next, member })) return see(await nextLocation(next, member.workspaceId, "/"));
    }
    if (!(await demoAuthDeps()).limiter.hit(`demo:${ip}`).allowed) return see("/demo?error=busy");
    const r = await signInAsPersona(await demoStore(), persona, { masterKey: masterKey() });
    const location = next ? await nextLocation(next, r.plan.workspace.id, r.location) : r.location;
    return see(location, sessionCookie(r.session.token, r.session.expiresAt));
  } catch (e) {
    logFailure("/api/auth/demo", e);
    return see("/demo?error=failed");
  }
}
