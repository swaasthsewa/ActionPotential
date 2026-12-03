// The user's reminders on Today (CR-02 W2-D2; CR2-R21.1): due ones first (overdue first), each with Done, Snooze 1 day,
// Snooze 3 days and a chosen date, as plain form posts (no JavaScript); then those coming up this week; then the week's
// calendar file. Server component. The view-model is userRemindersView in src/views/today-reminders.ts.
import type { ReminderItemView, UserRemindersView } from "../../src/views/today-reminders.ts";
import { SNOOZE_DAYS } from "../../src/views/today-reminders.ts";

function DueItem({ r }: { r: ReminderItemView }) {
  return (
    <li className="today-ureminder" data-reminder={r.id} data-overdue={r.overdue ? "true" : "false"}>
      <div className="today-ureminder-head">
        <a href={r.href}>{r.name}</a>
        <span className="pill glass">{r.kindLabel}</span>
        <span className={r.overdue ? "pill sun" : "pill glass"}>{r.due}</span>
      </div>
      {r.note ? <p className="small today-ureminder-note">{r.note}</p> : null}
      {r.withdrawn ? <p className="small muted">They withdrew consent, so do not contact them. Mark this reminder done.</p> : null}
      <div className="today-ureminder-actions">
        <form method="post" action={r.doneAction}>
          <button type="submit" className="btn line sm">
            <span>
              Done<span className="sr-suffix">: {r.title}</span>
            </span>
          </button>
        </form>
        {SNOOZE_DAYS.map((d) => (
          <form key={d} method="post" action={r.snoozeAction}>
            <input type="hidden" name="days" value={String(d)} />
            <button type="submit" className="btn line sm">
              <span>
                Snooze {d === 1 ? "1 day" : `${d} days`}
                <span className="sr-suffix">: {r.title}</span>
              </span>
            </button>
          </form>
        ))}
        <details className="today-ureminder-pick">
          <summary className="btn line sm">
            <span>
              Pick a date<span className="sr-suffix">: {r.title}</span>
            </span>
          </summary>
          <form method="post" action={r.snoozeAction} className="today-ureminder-date">
            <div className="field">
              <label htmlFor={`snooze-${r.id}`}>Snooze until</label>
              <input id={`snooze-${r.id}`} type="date" name="until" required min={r.snoozeMin} max={r.snoozeMax} defaultValue={r.snoozeMin} />
            </div>
            <button type="submit" className="btn line sm">
              <span>
                Snooze<span className="sr-suffix">: {r.title}</span>
              </span>
            </button>
          </form>
        </details>
        <a className="small today-ureminder-ics" href={r.icsHref}>
          <span>
            Add to calendar<span className="sr-suffix">: {r.title}</span>
          </span>
        </a>
      </div>
    </li>
  );
}

function UpcomingItem({ r }: { r: ReminderItemView }) {
  return (
    <li data-reminder={r.id}>
      <a href={r.href}>{r.name}</a> <span className="pill glass">{r.kindLabel}</span> <span className="pill glass">{r.due}</span>{" "}
      <a className="small today-ureminder-ics" href={r.icsHref}>
        <span>
          Add to calendar<span className="sr-suffix">: {r.title}</span>
        </span>
      </a>
    </li>
  );
}

export function UserReminderList({ view }: { view: UserRemindersView }) {
  return (
    <div className="today-ureminders" data-list="user-reminders">
      <p className="small muted">{view.note}</p>
      {view.due.length > 0 ? (
        <ul className="today-ureminder-list" aria-label="Due now">
          {view.due.map((r) => (
            <DueItem key={r.id} r={r} />
          ))}
        </ul>
      ) : null}
      {view.upcoming.length > 0 ? (
        <>
          <h4 className="today-ureminder-sub">Coming up this week</h4>
          <ul className="today-reminder-list" aria-label="Coming up this week">
            {view.upcoming.map((r) => (
              <UpcomingItem key={r.id} r={r} />
            ))}
          </ul>
        </>
      ) : null}
      <p className="small">
        <a className="today-ureminder-ics" href={view.weekIcsHref}>
          Download the next 7 days as a calendar file
        </a>
      </p>
    </div>
  );
}
