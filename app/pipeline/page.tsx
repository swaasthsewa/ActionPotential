// /pipeline (task 23.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/people.ts.
import { logFailure } from "../../src/web-log.ts";
import { workspaceClient, sessionOrRedirect } from "../../src/web-data.ts";
import { loadPeople } from "../../src/views/people-store.ts";
import { pipelinePageView, type PeopleLoad } from "../../src/views/people.ts";
import { PersonCard } from "../people/person-card.tsx";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const session = await sessionOrRedirect();
  let load: PeopleLoad;
  try {
    load = await loadPeople(await workspaceClient(), session.workspaceId);
  } catch (e) {
    logFailure("/pipeline", e);
    load = { ok: false };
  }
  const view = pipelinePageView(load);
  return (
    <main className="app-page">
      <h1>Pipeline</h1>
      <p className="app-lede">{view.sentence}</p>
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
      {view.columns.map((c) => (
        <section key={c.stage} aria-labelledby={`stage-${c.stage}`}>
          <h2 id={`stage-${c.stage}`}>
            {c.label} ({c.cards.length})
          </h2>
          <ul className="app-list">
            {c.cards.map((card) => (
              <PersonCard key={card.personId} card={card} />
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
