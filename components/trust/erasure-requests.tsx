// The owner's open erasure requests (CR-01 task 33.2; CR1-R42.4, OD-K = A), on Today and on `/consent`. Server component; the
// rows come from erasureRequestViews in src/views/erasure.ts. "Complete erasure" posts to /api/erasure/[id]/complete, which runs
// the owner erasure in one transaction and answers on Today. "Export this person" downloads the owner's JSON export first.
// Overdue requests carry a coral pill with the word, never colour alone. Styles: styles/pages/trust.css (.erasure-*).
import type { ErasureRequestView } from "../../src/views/erasure.ts";

export function ErasureRequests({ requests, headingLevel, className = "card pad" }: { requests: ErasureRequestView[] | null; headingLevel: 2 | 3; className?: string }) {
  const H = headingLevel === 2 ? "h2" : "h3";
  return (
    <section className={`${className} erasure-requests`} aria-labelledby="erasure-requests-h" data-list="erasure-requests">
      <H id="erasure-requests-h">Erasure requests</H>
      {requests === null ? (
        <p role="alert" className="app-error">
          The erasure requests could not be loaded right now. Nothing was changed. Try again in a moment.
        </p>
      ) : requests.length === 0 ? (
        <p className="small muted">No open erasure requests. A request appears here when someone chooses Erase my personal details on their receipt link.</p>
      ) : (
        <>
          <p className="small muted">Each request must be completed by its due date. Completing it erases the person&apos;s details and signs a new checkpoint; the ledger still verifies.</p>
          <ul className="erasure-list">
            {requests.map((r) => (
              <li key={r.id} className="card pad tint-bg2 erasure-item">
                <div className="erasure-who">
                  <strong>{r.who}</strong>
                  <span className="small muted">Requested {r.requested}</span>
                  <span className={`pill ${r.overdue ? "coral" : "glass"}`}>{r.overdue ? `Overdue: due ${r.due}` : `Due ${r.due}`}</span>
                </div>
                <div className="erasure-actions">
                  <a className="btn line sm" href={`/api/people/${encodeURIComponent(r.personId)}/export`} download>
                    <span>
                      Export this person<span className="sr-suffix">: {r.who}</span>
                    </span>
                  </a>
                  <form method="post" action={r.completeAction}>
                    <button type="submit" className="btn primary sm">
                      {r.completeLabel}
                      <span className="visually-hidden"> for {r.who}</span>
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
