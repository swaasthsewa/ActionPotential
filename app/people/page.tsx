// /people (task 23.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/people.ts.
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient, sessionOrRedirect } from "../../src/web-data.ts";
import { loadPeople } from "../../src/views/people-store.ts";
import { peoplePageView, type PeopleLoad } from "../../src/views/people.ts";
import { MAX_QUERY_CHARS } from "../../src/modules/people/search.ts";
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
    <main className="app-page">
      <h1>People</h1>
      <p className="app-lede">{view.sentence}</p>
      <form method="get" action="/people" className="auth-form" role="search">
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
      {view.action ? (
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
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
    </main>
  );
}
