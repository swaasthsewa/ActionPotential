// POST /api/events (task 15.1): the owner creates an event. UNVERIFIED: Next.js is not installed here; the logic is in src/views/events.ts.
import { logFailure } from "../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { eventStore, masterKey, settingsStore } from "../../../src/web-data.ts";
import { createEventAction } from "../../../src/views/events.ts";
import { isLimitRefused } from "../../../src/platform/limits/enforce.ts";
import { limitErrorCode } from "../../../src/views/limit-notices.ts";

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
    const result = await createEventAction({ store: await eventStore(), settings: await settingsStore(), masterKey: masterKey() }, gate.session, {
      name: field("name"),
      kind: field("kind"),
      venue: field("venue"),
      startsOn: field("startsOn"),
      endsOn: field("endsOn"),
    });
    return see(result.location);
  } catch (e) {
    // CR1-R56.5: a hard events_active limit refused the event inside the store's transaction; nothing was written.
    if (isLimitRefused(e)) return see(`/events/new?error=${limitErrorCode(e.key)}`);
    logFailure("/api/events", e);
    return see("/events/new?error=unavailable");
  }
}
