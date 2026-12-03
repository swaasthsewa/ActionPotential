// The Approval Desk after hand-over (CR-01 task 20.3; CR1-R32.2, CR1-R32.4; Addendum 15.14 D4): each Draft that left the desk
// with its status pill, the outcome strip (leaf tint) while an Outcome may be recorded, and the outcome log card once one is.
// A server component: the logic is in src/views/approval-outcomes.ts, and only the dialogs run script (outcome-dialog.tsx).
// Every button is a form posting to /api/drafts/[id]/outcome ("I sent it" to /api/drafts/[id]/sent, CR2-R9.1), so the strip
// works without script. Styles:
// styles/pages/approvals.css.
import { StatusBadge } from "../shell.tsx";
import { CountedTextarea, OutcomeDialog } from "./outcome-dialog.tsx";
import type { ClosedDeskView, ClosedDraftView, OutcomeLogView, OutcomeStripView, SentFormView } from "../../src/views/approval-outcomes.ts";

export function ClosedDrafts({ view }: { view: ClosedDeskView }) {
  if (view.rows.length === 0) return null;
  return (
    <section className="desk-closed" aria-labelledby="desk-closed-h">
      <h2 id="desk-closed-h">{view.heading}</h2>
      <p className="desk-closed-lede">{view.sentence}</p>
      <ol className="desk-closed-list">
        {view.rows.map((r) => (
          <ClosedDraft key={r.id} row={r} />
        ))}
      </ol>
    </section>
  );
}

function ClosedDraft({ row }: { row: ClosedDraftView }) {
  const headingId = `desk-closed-${row.id}`;
  return (
    <li className="card pad desk-closed-card" data-draft={row.id}>
      <article aria-labelledby={headingId}>
        <h3 id={headingId}>{row.heading}</h3>
        <p className="app-status">
          <StatusBadge kind={row.status.badge} detail={row.status.detail} />
        </p>
        {row.when ? <p className="small muted">{row.when}</p> : null}
        {row.notice && !row.log ? (
          <p className="outcome-notice" role="status">
            {row.notice}
          </p>
        ) : null}
        {row.log ? <OutcomeLog id={row.id} log={row.log} notice={row.notice} /> : null}
        {row.strip ? <OutcomeStrip id={row.id} strip={row.strip} /> : null}
        {row.text !== null || row.personHref ? (
          <div className="desk-closed-more">
            {row.text !== null ? (
              <details>
                <summary>Message you handed over</summary>
                <pre className="app-draft">{row.text}</pre>
              </details>
            ) : null}
            {row.personHref ? (
              <a className="desk-closed-link" href={row.personHref}>
                Open their timeline
              </a>
            ) : null}
          </div>
        ) : null}
      </article>
    </li>
  );
}

function OutcomeLog({ id, log, notice }: { id: string; log: OutcomeLogView; notice: string | null }) {
  const headingId = `outcome-log-${id}`;
  return (
    <section className="card pad tint-bg2 outcome-log" aria-labelledby={headingId}>
      {notice ? (
        <p className="outcome-notice" role="status">
          {notice}
        </p>
      ) : null}
      <h4 id={headingId}>{log.title}</h4>
      <p>{log.sentence}</p>
      {log.recordedOn ? <p className="small muted">{log.recordedOn}</p> : null}
    </section>
  );
}

/**
 * CR2-R9.1, CR2-R19.2: "I sent it · remind me on …". Its own route sets sent_confirmed_at and creates the Reminder on the day
 * chosen here: a radio group (1, 3 or 7 days, or On a date) and a date input, a plain form that needs no script.
 */
function SentForm({ id, form }: { id: string; form: SentFormView }) {
  const dateId = `remind-on-${id}`;
  const hintId = `${dateId}-hint`;
  return (
    <form method="post" action={form.action} className="sent-form">
      <fieldset className="sent-remind">
        <legend>{form.legend}</legend>
        <div className="sent-choices">
          {form.choices.map((c) => (
            <label key={c.value} className="sent-choice">
              <input type="radio" name="remind" value={c.value} defaultChecked={c.checked} />
              <span>{c.label}</span>
            </label>
          ))}
        </div>
        <div className="field sent-date">
          <label htmlFor={dateId}>{form.date.label}</label>
          <input id={dateId} name="remindOn" type="date" min={form.date.min ?? undefined} max={form.date.max ?? undefined} aria-describedby={hintId} />
          <p id={hintId} className="small muted">
            {form.date.hint}
          </p>
        </div>
      </fieldset>
      <button type="submit" className="btn sm leaf">
        {form.label}
      </button>
    </form>
  );
}

function OutcomeStrip({ id, strip }: { id: string; strip: OutcomeStripView }) {
  const headingId = `outcome-strip-${id}`;
  const kind = (outcome: string) => <input type="hidden" name="outcome" value={outcome} />;
  return (
    <section className="card pad tint-leaf outcome-strip" aria-labelledby={headingId}>
      <h4 id={headingId}>{strip.title}</h4>
      <p className="muted">{strip.explainer}</p>
      <div className="outcome-actions">
        {strip.sent ? <SentForm id={id} form={strip.sent} /> : null}
        {strip.replied ? (
          <OutcomeDialog label={strip.replied.label} title={strip.replied.title} className="btn sm line">
            <form method="post" action={strip.action} className="outcome-form">
              {kind("replied")}
              <CountedTextarea id={`outcome-note-${id}`} name="note" label={strip.replied.field} max={strip.replied.max} rows={5} hint={strip.replied.hint} />
              <button type="submit" className="btn primary">
                {strip.replied.submit}
              </button>
            </form>
          </OutcomeDialog>
        ) : null}
        {strip.won ? (
          <OutcomeDialog label={strip.won.label} title={strip.won.title} className="btn sm leaf">
            <form method="post" action={strip.action} className="outcome-form">
              {kind("won")}
              <div className="field">
                <label htmlFor={`outcome-value-${id}`}>{strip.won.field}</label>
                <p id={`outcome-value-${id}-hint`} className="small muted">
                  {strip.won.hint}
                </p>
                <input
                  id={`outcome-value-${id}`}
                  name="value"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  maxLength={20}
                  defaultValue={strip.won.value}
                  aria-describedby={`outcome-value-${id}-hint`}
                />
              </div>
              <button type="submit" className="btn primary">
                {strip.won.submit}
              </button>
            </form>
          </OutcomeDialog>
        ) : null}
        {strip.clearNo ? (
          <form method="post" action={strip.action}>
            {kind("clear_no")}
            <button type="submit" className="btn sm line">
              {strip.clearNo.label}
            </button>
          </form>
        ) : null}
        {strip.lost ? (
          <OutcomeDialog label={strip.lost.label} title={strip.lost.title} className="btn sm line">
            <form method="post" action={strip.action} className="outcome-form">
              {kind("lost")}
              <CountedTextarea id={`outcome-reason-${id}`} name="reason" label={strip.lost.field} max={strip.lost.max} rows={3} />
              <button type="submit" className="btn primary">
                {strip.lost.submit}
              </button>
            </form>
          </OutcomeDialog>
        ) : null}
      </div>
      {strip.noDealNote ? <p className="small">{strip.noDealNote}</p> : null}
    </section>
  );
}
