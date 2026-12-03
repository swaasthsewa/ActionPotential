// Shared wiring of the /api/reminders routes (CR-02 W2-D2, W2-D3, W2-D4). UNVERIFIED: Next.js is not installed here; the
// logic is in src/views/today-reminders.ts, src/views/today-brief.ts and src/modules/next-action/calendar.ts (unit tested).
// The `_lib` folder is private to the App Router, so nothing here is a route. The reminder contract runs as the signed-in
// member (actingAs), on the Web process's workspace client, so every change writes its audit row with that member.
import { logFailure } from "../../../../src/web-log.ts";
import { workspaceClient } from "../../../../src/web-data.ts";
import type { SessionInfo } from "../../../../src/platform/auth/session.ts";
import type { WorkspaceContext } from "../../../../src/platform/clock/index.ts";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { actingAs, done, scheduleReminder, snooze } from "../../../../src/modules/next-action/contracts.ts";
import { reminderTodayFor } from "../../../../src/views/today-store.ts";
import type { ReminderActionDeps } from "../../../../src/views/today-reminders.ts";

export const see = (location: string): Response => new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });

export const plain = (status: number, body: string): Response =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function workspaceCtx(session: SessionInfo): Promise<WorkspaceContext> {
  const { workspaceId, clockOffsetDays } = await loadWorkspaceContext(await workspaceClient(), session.workspaceId);
  return { workspaceId, clockOffsetDays };
}

/** The reminder contract bound to the member and workspace of the session. */
export async function reminderDeps(session: SessionInfo, where: string): Promise<ReminderActionDeps> {
  const ctx = actingAs(await workspaceCtx(session), session.memberId);
  return {
    schedule: (input) => scheduleReminder(input, ctx),
    done: (id) => done(id, ctx),
    snooze: (id, until) => snooze(id, until, ctx),
    today: async () => reminderTodayFor(await workspaceClient(), session.workspaceId),
    onFailure: (e) => logFailure(where, e),
  };
}

/** The form of a POST, or an empty one when the body cannot be read (the actions then refuse with fixed codes). */
export async function formOf(req: Request): Promise<FormData> {
  try {
    return await req.formData();
  } catch {
    return new FormData();
  }
}
