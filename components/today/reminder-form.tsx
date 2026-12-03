// "Add a reminder" for one person (CR-02 W2-D2; CR2-R21.1, CR2-R20.4): due date, kind and an optional note, posted without
// JavaScript to POST /api/reminders, which calls scheduleReminder as the signed-in member and answers 303 back to the person
// page with ?done=reminder_added or ?error=reminder_<code>. Exported for zone ZC to mount on /people/[id]:
//   <ReminderForm personId={id} workspaceId={session.workspaceId} personName={name} query={searchParams} />
// Pass `query` and the form shows the notice for those codes itself (other codes are ignored). Server component: it reads
// the workspace's "today" once for the date field's default and bounds, and still renders without them if that read fails
// (the route checks the date anyway). View-model: reminderFormView in src/views/today-reminders.ts.
import "../../styles/pages/today-reminders.css";
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient } from "../../src/web-data.ts";
import { reminderTodayFor } from "../../src/views/today-store.ts";
import { PERSON_FORM_ANCHOR, reminderFormView, reminderNotice } from "../../src/views/today-reminders.ts";

export interface ReminderFormProps {
  personId: string;
  workspaceId: string;
  personName?: string | null;
  /** The page's query, for the ?done= and ?error= notice after a post. */
  query?: Record<string, string | string[] | undefined>;
  /** The heading level inside the page (default 2). */
  headingLevel?: 2 | 3;
  className?: string;
}

export async function ReminderForm({ personId, workspaceId, personName, query, headingLevel = 2, className }: ReminderFormProps) {
  let today: string | null = null;
  try {
    today = await reminderTodayFor(await workspaceClient(), workspaceId);
  } catch (e) {
    logFailure("reminder form today", e);
  }
  const view = reminderFormView({ personId, personName, today });
  const notice = query ? reminderNotice({ done: query.done, error: query.error }) : null;
  const H = headingLevel === 3 ? "h3" : "h2";
  const ids = { heading: `${PERSON_FORM_ANCHOR}-h`, due: `${PERSON_FORM_ANCHOR}-due`, kind: `${PERSON_FORM_ANCHOR}-kind`, note: `${PERSON_FORM_ANCHOR}-note`, noteHint: `${PERSON_FORM_ANCHOR}-note-hint` };
  return (
    <section id={PERSON_FORM_ANCHOR} className={className ?? "card pad reminder-form"} aria-labelledby={ids.heading}>
      <H id={ids.heading}>{view.heading}</H>
      {notice ? (
        <p role={notice.kind} className={notice.kind === "alert" ? "app-error" : "app-status"}>
          {notice.text}
        </p>
      ) : null}
      <form method="post" action={view.action} className="reminder-form-fields">
        <input type="hidden" name="personId" value={view.personId} />
        <input type="hidden" name="back" value={view.back} />
        <div className="field">
          <label htmlFor={ids.due}>Due on</label>
          <input
            id={ids.due}
            type="date"
            name="dueOn"
            required
            {...(view.dueDefault ? { defaultValue: view.dueDefault } : {})}
            {...(view.dueMin ? { min: view.dueMin } : {})}
            {...(view.dueMax ? { max: view.dueMax } : {})}
          />
        </div>
        <div className="field">
          <label htmlFor={ids.kind}>Kind</label>
          <select id={ids.kind} name="kind" defaultValue="follow_up" required>
            {view.kinds.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={ids.note}>Note (optional)</label>
          <textarea id={ids.note} name="note" rows={3} maxLength={view.noteMax} aria-describedby={ids.noteHint} />
          <p id={ids.noteHint} className="small muted">
            Up to {view.noteMax} characters. Calendar files leave out any phone number or email in the note.
          </p>
        </div>
        <button type="submit" className="btn primary">
          Add reminder
        </button>
      </form>
    </section>
  );
}
