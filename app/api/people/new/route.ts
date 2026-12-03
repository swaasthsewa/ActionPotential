// POST /api/people/new (CR-02 W2-C4; CR2-R20.1, CR2-R20.2, CR2-P8): the quick lead, from the drawer (components/quick-lead/**)
// or the page without script (/people/new). Form fields: name, phone, email, organisation, quote (rupees as typed), note,
// consent (staff_verbal, card_given or ask_via_qr), draft (1 for "Draft a follow-up now") and an optional event (uuid).
// It calls createPersonManual as the signed-in member, then composeDraft (origin manual) when asked and no possible match is
// waiting, and answers 303 to /people/new with fixed codes (quickLeadAction in src/views/people-new.ts).
// UNVERIFIED: Next.js is not installed here; the logic is in src/views/people-new.ts and src/modules/people/manual-pg.ts.
import { logFailure } from "../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../src/auth-server.ts";
import { eventStore, workspaceClient } from "../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { createPersonManual } from "../../../../src/modules/people/contracts.ts";
import { enteredBy, ManualPersonRefused } from "../../../../src/modules/people/manual.ts";
import { composeDraft } from "../../../../src/modules/drafts/contracts.ts";
import { reminderTodayFor } from "../../../../src/views/today-store.ts";
import { eventOnDay, QUICK_LEAD_PAGE, quickLeadAction } from "../../../../src/views/people-new.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { workspaceId, memberId } = gate.session;
  try {
    const data = await req.formData();
    const field = (k: string): string | undefined => {
      const v = data.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const client = await workspaceClient();
    const { clockOffsetDays } = await loadWorkspaceContext(client, workspaceId);
    const ctx = { workspaceId, clockOffsetDays };
    const result = await quickLeadAction(
      {
        ctx,
        memberId,
        create: (input, c) => createPersonManual(input, enteredBy(c, memberId)),
        compose: composeDraft,
        boothEvent: async (named) => {
          const events = await eventStore();
          if (named && (await events.get(workspaceId, named))) return named;
          return eventOnDay(await events.list(workspaceId), await reminderTodayFor(client, workspaceId));
        },
        refusalCode: (e) => (e instanceof ManualPersonRefused ? e.code : null),
        onError: (e) => logFailure("/api/people/new", e),
      },
      {
        name: field("name"),
        phone: field("phone"),
        email: field("email"),
        organisation: field("organisation"),
        quote: field("quote"),
        note: field("note"),
        consent: field("consent"),
        draft: field("draft"),
        event: field("event"),
      },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/people/new", e);
    return see(`${QUICK_LEAD_PAGE}?error=unavailable`);
  }
}
