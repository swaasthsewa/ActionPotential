// GET /api/demo/open?to=<key> (CR-01 task 38.1; CR1-R24.2, CR1-R24.3, Addendum 15.6): opens a page whose id exists only inside
// the visitor's own demo copy (Expo Mode, a sample person's Stitch_Board or card X-ray), for the Judge_Tour and showcase links
// inside a copy. Read-only: it looks the id up and redirects; it never creates a copy or changes anything, so a GET is safe.
// The target comes from the fixed allow-list in src/views/demo-next.ts. Outside a live copy it goes to /demo with the same
// target, where one button starts a copy and opens it.
import { logFailure } from "../../../../src/web-log.ts";
import { requireSession } from "../../../../src/auth-server.ts";
import { demoNextLookups, isDemoCopy } from "../../../../src/web-data.ts";
import { demoStartHref, parseDemoNext, resolveDemoNext } from "../../../../src/views/demo-next.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function GET(req: Request): Promise<Response> {
  const to = new URL(req.url).searchParams.get("to");
  const next = parseDemoNext(to);
  if (!next || to === null) return see("/");
  try {
    const gate = await requireSession();
    if (!gate.ok || !(await isDemoCopy(gate.session.workspaceId))) return see(demoStartHref(to));
    return see(await resolveDemoNext(next, await demoNextLookups(gate.session.workspaceId)));
  } catch (e) {
    logFailure("/api/demo/open", e);
    return see("/");
  }
}
