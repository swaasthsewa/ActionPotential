// /people/[id] (task 23.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/people.ts.
import { logFailure } from "../../../src/web-log.ts";
import { notFound } from "next/navigation";
import { workspaceClient, sessionOrRedirect } from "../../../src/web-data.ts";
import { loadPersonDetail } from "../../../src/views/people-store.ts";
import { personDetailView } from "../../../src/views/people.ts";
import { Simulated, StatusBadge } from "../../../components/shell.tsx";

export const dynamic = "force-dynamic";

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await sessionOrRedirect();
  const { id } = await params;
  let view;
  try {
    view = personDetailView(await loadPersonDetail(await workspaceClient(), session.workspaceId, id));
  } catch (e) {
    logFailure("/people/[id]", e);
    view = personDetailView({ ok: false });
  }
  if (view.state === "missing") notFound();
  const card = view.card;
  return (
    <main className="app-page">
      <h1>{card ? card.name : "Person"}</h1>
      <p className="app-lede">{view.sentence}</p>
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {card ? (
        <section>
          {card.organisation ? <p>{card.organisation}</p> : null}
          <p>Stage: {card.stageLabel}</p>
          <p>
            Next: {card.nextAction.label}. {card.nextAction.reason} {card.nextAction.simulated ? <Simulated /> : null}
          </p>
          <p className="app-status">
            <StatusBadge kind={card.consentBadge} />
          </p>
        </section>
      ) : null}
      <ol className="app-list seam-rail seam">
        {view.timeline.map((t) => (
          <li key={t.id} className="app-card">
            <h2>
              {t.date}: {t.title}
            </h2>
            <p>{t.summary}</p>
            {t.evidence ? (
              <details>
                <summary>Evidence</summary>
                <p>{t.evidence.source}</p>
                {t.evidence.quote ? <blockquote>{t.evidence.quote}</blockquote> : null}
              </details>
            ) : null}
          </li>
        ))}
      </ol>
      {view.action ? (
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      ) : null}
    </main>
  );
}
