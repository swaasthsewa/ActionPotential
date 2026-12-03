// /people (task 23.3), in the (list) route group with its loading state. UNVERIFIED: Next.js is not installed here. The logic is in src/views/people.ts.
// CR-02 W2-C6 (CR2-R20.5, CR2-R32.6): on AppPage (h1 "People: <sentence>"); W2-C4 (CR2-R20.1): "Add a person" opens the quick
// lead drawer (a link to /people/new without script), and the empty state offers it beside "Add your first import".
import "../../../styles/pages/people.css";
import { logFailure } from "../../../src/web-log.ts";
import { workspaceClient, sessionOrRedirect } from "../../../src/web-data.ts";
import { loadPeople } from "../../../src/views/people-store.ts";
import { peoplePageView, type PeopleLoad } from "../../../src/views/people.ts";
import { MAX_QUERY_CHARS } from "../../../src/modules/people/search.ts";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { QuickLead, QuickLeadOpener } from "../../../components/quick-lead/quick-lead.tsx";
import { PersonCard } from "./person-card.tsx";

export const dynamic = "force-dynamic";

export default async function PeoplePage({ searchParams }: { searchParams?: Promise<{ q?: string | string[] }> }) {
  const session = await sessionOrRedirect();
  const sp = await searchParams;
  const q = (Array.isArray(sp?.q) ? sp?.q[0] : sp?.q) ?? "";
  let load: PeopleLoad;
  try {
    load = await loadPeople(await workspaceClient(), session.workspaceId);
  } catch (e) {
    logFailure("/people", e);
    load = { ok: false };
  }
  const view = await peoplePageView(load, q.slice(0, MAX_QUERY_CHARS));
  return (
    <AppPage kicker="People" title={view.sentence} className="people-page" actions={
        <>
          <QuickLead />
          {/* CR2-R28.1 (W2-H3): the owner's CSV export. */}
          {session.role === "owner" ? (
            <form method="post" action="/api/exports/people">
              <button type="submit" className="btn line">
                Download people (CSV)
              </button>
            </form>
          ) : null}
        </>
      }
    >
      <form method="get" action="/people" className="auth-form people-search" role="search">
        <label>
          Search by name, organisation, event or tag
          <input name="q" defaultValue={view.query} maxLength={MAX_QUERY_CHARS} />
        </label>
        <button type="submit">Search</button>
      </form>
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action || view.addPerson ? (
        <div className="people-empty-actions">
          {view.action ? (
            <a className="app-button" href={view.action.href}>
              {view.action.label}
            </a>
          ) : null}
          {view.addPerson ? <QuickLeadOpener label={view.addPerson.label} /> : null}
        </div>
      ) : null}
      <ul className="app-list">
        {view.cards.map((card) => (
          <PersonCard key={card.personId} card={card} />
        ))}
        {view.statusOnly.map((s, i) => (
          <li key={`s${i}`} className="app-card">
            {s}
          </li>
        ))}
      </ul>
    </AppPage>
  );
}
