// /events (task 15.1, AC-R2.6). UNVERIFIED: Next.js is not installed here. The logic is in src/views/events.ts.
import { sessionOrRedirect, eventStore, settingsStore } from "../../src/web-data.ts";
import { eventsListView } from "../../src/views/events.ts";
import { WORKSPACE_SETTINGS_HREF } from "../../src/views/settings.ts";
import { PageSummary, StateBlock } from "../../components/shell.tsx";
import { emptyState } from "../../components/shell-model.ts";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const session = await sessionOrRedirect();
  const [rows, settings] = await Promise.all([(await eventStore()).list(session.workspaceId), (await settingsStore()).get(session.workspaceId)]);
  const view = eventsListView(session.role, rows, settings);
  return (
    <main className="app-page">
      <h1>Events</h1>
      <PageSummary sentence={view.sentence} fallback="Your events." />
      {view.needsGrievance && view.canCreate ? (
        <p role="status" className="app-status">
          {view.needsGrievance} <a href={WORKSPACE_SETTINGS_HREF}>Open workspace settings</a>
        </p>
      ) : null}
      {view.canCreate ? (
        <p>
          <a className="app-button" href="/events/new">Add an event</a>
        </p>
      ) : null}
      {view.state === "empty" ? (
        <StateBlock state={emptyState("No events yet.", view.canCreate ? { label: "Add an event", href: "/events/new" } : { label: "Back to Today", href: "/" })} />
      ) : (
        <ul className="app-list">
          {view.items.map((i) => (
            <li key={i.id} className="app-card">
              <a href={i.href}>{i.name}</a>
              <p className="app-muted">{i.kindLabel}. {i.when}.</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
