// POST /api/reminders (CR-02 W2-D2; CR2-R21.1, CR2-R11.1): the reminder form on the person page (components/today/
// reminder-form.tsx) adds a reminder through scheduleReminder, as the signed-in member. No JavaScript needed: answers 303 to
// the person page (or Today) with ?done=reminder_added or ?error=reminder_<code> (src/views/today-reminders.ts).
// UNVERIFIED: Next.js is not installed here; the logic is addReminderAction (unit tested).
import { crossSite, requireSession } from "../../../src/auth-server.ts";
import { logFailure } from "../../../src/web-log.ts";
import { addReminderAction, backPath, reminderLocation } from "../../../src/views/today-reminders.ts";
import { formOf, reminderDeps, see } from "./_lib/deps.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  if (crossSite(req)) return new Response("Requests from another site are refused.", { status: 403 });
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const form = await formOf(req);
  try {
    return see(await addReminderAction(form, await reminderDeps(gate.session, "/api/reminders")));
  } catch (e) {
    logFailure("/api/reminders", e);
    return see(reminderLocation(backPath(form.get("back")), { error: "reminder_failed" }));
  }
}
