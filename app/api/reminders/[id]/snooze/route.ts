// POST /api/reminders/[id]/snooze (CR-02 W2-D2; CR2-R21.1): "Snooze 1 day", "Snooze 3 days" (`days`) or a chosen date
// (`until`) on Today, through the reminder contract, as the signed-in member. Answers 303 to Today with
// ?done=reminder_snoozed or ?error=reminder_<code>. UNVERIFIED: Next.js is not installed here; the logic is
// snoozeReminderAction in src/views/today-reminders.ts (unit tested).
import { crossSite, requireSession } from "../../../../../src/auth-server.ts";
import { logFailure } from "../../../../../src/web-log.ts";
import { backPath, reminderLocation, snoozeReminderAction } from "../../../../../src/views/today-reminders.ts";
import { formOf, reminderDeps, see } from "../../_lib/deps.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  const form = await formOf(req);
  try {
    return see(await snoozeReminderAction(id, form, await reminderDeps(gate.session, "/api/reminders/[id]/snooze")));
  } catch (e) {
    logFailure("/api/reminders/[id]/snooze", e);
    return see(reminderLocation(backPath(form.get("back")), { error: "reminder_failed" }));
  }
}
