// /events (task 15.1, AC-R2.6). UNVERIFIED: Next.js is not installed here. The logic is in src/views/events.ts.
// CR-02 W1-E2 (CR2-R12.2): the installed app starts here. Each event links straight into Expo Mode, and OfflineReady asks the
// service worker to keep this list and those capture screens, so an offline launch shows the list and opens a capture screen.
// CR-02 W2-E9 (CR2-R32.1): on the V1 shell, AppPage with the kicker "Events" and the list's status sentence as the heading.
import { sessionOrRedirect, eventStore, settingsStore } from "../../../src/web-data.ts";
import { eventsListView } from "../../../src/views/events.ts";
import { WORKSPACE_SETTINGS_HREF } from "../../../src/views/settings.ts";
import { StateBlock } from "../../../components/shell.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { emptyState, summarySlot } from "../../../components/shell-model.ts";
import { OfflineReady } from "../../../components/expo/offline-ready.tsx";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const session = await sessionOrRedirect();
  const [rows, settings] = await Promise.all([(await eventStore()).list(session.workspaceId), (await settingsStore()).get(session.workspaceId)]);
  const view = eventsListView(session.role, rows, settings);
  return (
    <AppPage
      kicker="Events"
      title={summarySlot(view.sentence, "Your events.")}
      actions={
        view.canCreate ? (
          <a className="app-button" href="/events/new">
            Add an event
          </a>
        ) : null
      }
      notice={
        view.needsGrievance && view.canCreate ? (
          <p role="status" className="app-status">
            {view.needsGrievance} <a href={WORKSPACE_SETTINGS_HREF}>Open workspace settings</a>
          </p>
        ) : null
      }
    >
      {view.state === "empty" ? (
        <StateBlock state={emptyState("No events yet.", view.canCreate ? { label: "Add an event", href: "/events/new" } : { label: "Back to Today", href: "/" })} />
      ) : (
        <ul className="app-list">
          {view.items.map((i) => (
            <li key={i.id} className="app-card">
              <a href={i.href}>{i.name}</a>
              <p className="app-muted">{i.kindLabel}. {i.when}.</p>
              <p>
                {/* The event's name is the link above in the same item; it is kept out of this name so a link search for the event finds one. */}
                <a href={i.captureHref}>Open Expo Mode</a>
              </p>
            </li>
          ))}
        </ul>
      )}
      <OfflineReady capturePaths={view.offlinePaths} />
    </AppPage>
  );
}
