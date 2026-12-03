// /events/new (task 15.1), owner only. UNVERIFIED: Next.js is not installed here. Refuses until a grievance contact is set (AC-R14.5).
// CR-02 W2-E9 (CR2-R32.1): on the V1 shell (AppPage, kicker "Events"). The staff refusal is the shared OwnerOnly component.
import { sessionOrRedirect, settingsStore } from "../../../src/web-data.ts";
import { ownerOnlyView } from "../../../src/views/error-pages.ts";
import { eventErrorText, newEventView } from "../../../src/views/events.ts";
import { OwnerOnly } from "../../../components/owner-only.tsx";
import { Field } from "../../../components/shell.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { LimitRefusalNotice } from "../../../components/limit-notices.tsx";

export const dynamic = "force-dynamic";

export default async function NewEventPage({ searchParams }: { searchParams?: Promise<{ error?: string | string[] }> }) {
  const session = await sessionOrRedirect();
  // CR1-R13.1: a staff member sees the refusal here, not a redirect with a hidden error.
  const refused = ownerOnlyView(session.role, "/events/new");
  // The refusal is components/owner-only.tsx (Z0's), shared with /consent and /admin; its AppPage form is a request to Z0.
  if (refused) return <OwnerOnly title="Add an event" view={refused} />;
  const q = (await searchParams) ?? {};
  const view = newEventView(session.role, await (await settingsStore()).get(session.workspaceId));
  // Only fixed text: the code from the URL picks a message, and an unknown code shows nothing (AC-R30, settingsErrorText).
  const errorText = eventErrorText(Array.isArray(q.error) ? q.error[0] : q.error);
  return (
    <AppPage
      kicker="Events"
      title="Add an event"
      lede="A poster and a sign-up page are made for each event."
      notice={
        <>
          {errorText ? <p role="alert" className="app-error">{errorText}</p> : null}
          <LimitRefusalNotice session={session} error={Array.isArray(q.error) ? q.error[0] : q.error} />
        </>
      }
    >
      {view.blocked ? (
        <p role="alert" className="app-error">
          {view.blocked.reason} <a href={view.blocked.href}>Open workspace settings</a>
        </p>
      ) : (
        <form method="post" action="/api/events" className="auth-form">
          <Field label="Event name">
            <input name="name" required maxLength={120} />
          </Field>
          <Field label="Kind of event">
            <select name="kind" required defaultValue="trade_show">
              {view.kinds.map((k) => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Venue" hint="Optional.">
            <input name="venue" maxLength={200} />
          </Field>
          <Field label="Start date" hint="Year-month-day, for example 2026-03-14. Optional.">
            <input name="startsOn" type="date" />
          </Field>
          <Field label="End date" hint="Optional.">
            <input name="endsOn" type="date" />
          </Field>
          <section className="app-card">
            <h2>What visitors are told</h2>
            <p>{view.noticePreview}</p>
            <p className="app-muted">Change this wording in Settings. It is saved with the event.</p>
            <p className="app-muted">{view.collegeFairNote}</p>
          </section>
          <button type="submit" className="app-button">Create event</button>
        </form>
      )}
    </AppPage>
  );
}
