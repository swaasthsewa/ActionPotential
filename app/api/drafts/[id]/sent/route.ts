// POST /api/drafts/[id]/sent (CR-02 W1-B1; CR2-R9.1, CR2-R9.2, CR2-P7; D6 = A): "I sent it". Opening a draft in WhatsApp or
// mail only records `handed_over`; this is the user's own word that they sent it from their app, and the only thing that
// marks a draft as sent (drafts.sent_confirmed_at). It writes the "sent" Outcome with its reminder and one audit row in one
// transaction (confirmSent in src/modules/outcomes/pg-store.ts) and answers 303 to `/approvals?outcome=sent&draft=<id>`, or to
// `/approvals?error=<code>` (OUTCOME_ERRORS in src/views/outcome.ts). Nothing is sent by the App.
// CR2-R19.2 (W2-B5): form fields `remind` ("1", "3" or "7" days, or "date") and `remindOn` (YYYY-MM-DD, the date input; a filled
// date wins). The Reminder is created through scheduleReminder with the member as the actor; a day the reminders module refuses
// (before today, more than 731 days ahead) answers a fixed `remind_*` code and records nothing.
// UNVERIFIED: Next.js is not installed here; the logic is in src/views/outcome.ts and src/modules/outcomes.
import { logFailure } from "../../../../../src/web-log.ts";
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { workspaceTx } from "../../../../../src/web-data.ts";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { confirmSent } from "../../../../../src/modules/outcomes/pg-store.ts";
import { outcomeAction, OUTCOME_BACK } from "../../../../../src/views/outcome.ts";

export const dynamic = "force-dynamic";

const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  try {
    const data = await req.formData().catch(() => null);
    const field = (k: string): string | undefined => {
      const v = data?.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const when = { remind: field("remind"), remindOn: field("remindOn") };
    const client = (await workspaceTx()).client;
    const session = gate.session;
    const result = await outcomeAction(
      {
        record: async (draftId) => {
          const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(client, session.workspaceId);
          return confirmSent(client, { workspaceId, clockOffsetDays }, draftId, session.memberId, when);
        },
      },
      id,
      { outcome: "sent" },
    );
    return see(result.location);
  } catch (e) {
    logFailure("/api/drafts/[id]/sent", e);
    return see(`${OUTCOME_BACK}?error=unavailable`);
  }
}
