// GET /api/reminders/week.ics (CR-02 W2-D3; CR2-R21.2): the open reminders from today to today + 6 as one RFC 5545 calendar
// file, for a signed-in member of the workspace (forced RLS scopes the read). An overdue reminder sits on today. First names,
// kinds and notes only (phones and emails in a note are replaced), never a phone or an email. The static segment wins over
// [id], so this path is never read as a reminder id. UNVERIFIED: Next.js is not installed here; the file is built by
// weekCalendar in src/modules/next-action/calendar.ts (unit tested by parsing it back).
import { requireSession } from "../../../../src/auth-server.ts";
import { logFailure } from "../../../../src/web-log.ts";
import { appBaseUrl, workspaceClient } from "../../../../src/web-data.ts";
import { now } from "../../../../src/platform/clock/index.ts";
import { addDays } from "../../../../src/modules/next-action/reminders.ts";
import { calendarReminders } from "../../../../src/modules/next-action/calendar-pg-store.ts";
import { uidHost, weekCalendar, WEEK_DAYS } from "../../../../src/modules/next-action/calendar.ts";
import { reminderTodayFor } from "../../../../src/views/today-store.ts";
import { plain, see, workspaceCtx } from "../_lib/deps.ts";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  try {
    const client = await workspaceClient();
    const ctx = await workspaceCtx(gate.session);
    const today = await reminderTodayFor(client, ctx.workspaceId);
    const rows = await calendarReminders(client, ctx.workspaceId, addDays(today, WEEK_DAYS - 1));
    const body = weekCalendar(rows, { today, at: now(ctx), host: uidHost(appBaseUrl()) });
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="reminders-week.ics"', "Cache-Control": "no-store" },
    });
  } catch (e) {
    logFailure("/api/reminders/week.ics", e);
    return plain(503, "The calendar file could not be made right now. Nothing was changed. Try again in a moment.");
  }
}
