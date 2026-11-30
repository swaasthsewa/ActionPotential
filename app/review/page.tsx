// /review (task 17.4). UNVERIFIED: Next.js is not installed here. The logic is in src/views/review.ts. Read only for now.
import { logFailure } from "../../src/web-log.ts";
import { dataClient, sessionOrRedirect } from "../../src/web-data.ts";
import { loadReviewRecords } from "../../src/views/review-store.ts";
import { reviewPageView } from "../../src/views/review.ts";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const session = await sessionOrRedirect();
  let view;
  try {
    view = reviewPageView({ ok: true, records: await loadReviewRecords(await dataClient(), session.workspaceId) });
  } catch (e) {
    logFailure("/review", e);
    view = reviewPageView({ ok: false });
  }
  return (
    <main className="app-page">
      <h1>Review</h1>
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
      <ul className="app-list">
        {view.rows.map((r) => (
          <li key={r.id} className="app-card">
            <h2>{r.reasonLabel}</h2>
            <p>{r.detail}</p>
            {r.fact ? (
              <p>
                {r.fact.label}: {r.fact.value} ({r.fact.trusted ? "treated as true" : "not treated as true until you confirm it"})
              </p>
            ) : null}
            {r.evidence ? (
              <details>
                <summary>Evidence</summary>
                <blockquote>{r.evidence}</blockquote>
              </details>
            ) : null}
            <p>
              From {r.importHref ? <a href={r.importHref}>{r.importLabel}</a> : r.importLabel}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
