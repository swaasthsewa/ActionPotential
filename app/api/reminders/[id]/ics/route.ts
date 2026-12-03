// GET /api/reminders/[id]/ics (CR-02 W2-D3; CR2-R21.2): one open reminder as an RFC 5545 calendar file, for a signed-in member
// of its workspace (forced RLS scopes the read). The file holds the person's first name, the kind and the note only (phones and
// emails in the note are replaced), never a phone or an email. UNVERIFIED: Next.js is not installed here; the file is built
// by reminderCalendar in src/modules/next-action/calendar.ts (unit tested by parsing it back).
import { requireSession } from "../../../../../src/auth-server.ts";
import { logFailure } from "../../../../../src/web-log.ts";
import { appBaseUrl, workspaceClient } from "../../../../../src/web-data.ts";
import { now } from "../../../../../src/platform/clock/index.ts";
import { calendarReminder } from "../../../../../src/modules/next-action/calendar-pg-store.ts";
import { reminderCalendar, uidHost } from "../../../../../src/modules/next-action/calendar.ts";
import { reminderTodayFor } from "../../../../../src/views/today-store.ts";
import { plain, see, workspaceCtx } from "../../_lib/deps.ts";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const gate = await requireSession();
  if (!gate.ok) return see(gate.redirect);
  const { id } = await params;
  try {
    const client = await workspaceClient();
    const ctx = await workspaceCtx(gate.session);
    const row = await calendarReminder(client, ctx.workspaceId, id);
    if (!row) return plain(404, "That reminder was not found, or it is already done.");
    const body = reminderCalendar(row, { today: await reminderTodayFor(client, ctx.workspaceId), at: now(ctx), host: uidHost(appBaseUrl()) });
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="reminder.ics"', "Cache-Control": "no-store" },
    });
  } catch (e) {
    logFailure("/api/reminders/[id]/ics", e);
    return plain(503, "The calendar file could not be made right now. Nothing was changed. Try again in a moment.");
  }
}
