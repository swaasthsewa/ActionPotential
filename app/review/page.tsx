// /review (task 17.4, AC-R7.1 to AC-R7.4). UNVERIFIED: Next.js is not installed here. The logic is in src/views/review.ts; the
// buttons post to /api/review, which answers with a fixed ?done= or ?error= code mapped to fixed text here.
// CR-01 task 24.1 (CR1-R34a.2): the "Merged" history lists applied merges, each with "Undo stitch / split source", which posts
// to /api/people/[id]/unstitch and comes back with ?unstitched=1 or an unstitch ?error= code.
// CR-02 W2-C6 (CR2-R20.5, CR2-R32.6): on AppPage (h1 "Review: <sentence>"); the empty state offers "Add a person" (the quick
// lead) beside "See your imports". W2-C4 (CR2-R20.2, CR2-P8): "Possible matches" lists a new person's possible match, which only
// a reviewer resolves: "Same person" (an undoable merge) or "Keep as two people" (action match_same or match_keep). W3-C8
// (CR2-R34.1): the same list holds booth forms, handshake answers and cards; "Same person" is not offered for someone under 18.
import "../../components/review-screens.css";
import { logFailure } from "../../src/web-log.ts";
import { dataPool, sessionOrRedirect } from "../../src/web-data.ts";
import { createPgTx } from "../../src/platform/tenancy/pg-tx.ts";
import { loadAcceptAllRecords, loadDuplicateRecords, loadPendingMatches, loadReviewRecords } from "../../src/views/review-store.ts";
import { AppPage } from "../../components/shell/app-page.tsx";
import { QuickLead } from "../../components/quick-lead/quick-lead.tsx";
import { MAX_VALUE_CHARS, reviewDoneMessage, reviewErrorMessage, reviewPageView } from "../../src/views/review.ts";
import { Simulated, StatusBadge } from "../../components/shell.tsx";
import { loadMerges } from "../../src/views/unstitch-store.ts";
import { mergeHistoryRows, unstitchedNotice, unstitchErrorMessage, type MergeHistoryRow } from "../../src/views/unstitch.ts";

export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export default async function ReviewPage({ searchParams }: { searchParams?: Promise<{ error?: string | string[]; done?: string | string[]; unstitched?: string | string[] }> }) {
  const session = await sessionOrRedirect();
  const q = await searchParams;
  const flash = reviewErrorMessage(one(q?.error)) ?? unstitchErrorMessage(one(q?.error));
  const done = flash ? null : (reviewDoneMessage(one(q?.done)) ?? unstitchedNotice(one(q?.unstitched)));
  let merged: MergeHistoryRow[] = [];
  let view;
  try {
    // One connection per workspace transaction: the autocommitting dataClient could run set_config and the query on two connections.
    const client = createPgTx(await dataPool()).client;
    const [records, duplicates, matches, acceptAll, merges] = await Promise.all([
      loadReviewRecords(client, session.workspaceId),
      loadDuplicateRecords(client, session.workspaceId),
      loadPendingMatches(client, session.workspaceId),
      loadAcceptAllRecords(client, session.workspaceId),
      loadMerges(client, session.workspaceId),
    ]);
    merged = mergeHistoryRows(merges);
    view = reviewPageView({ ok: true, records, duplicates, matches, acceptAll });
  } catch (e) {
    logFailure("/review", e);
    view = reviewPageView({ ok: false });
  }
  return (
    <AppPage kicker="Review" title={view.sentence} className="review-page">
      {flash ? (
        <p className="app-error" role="alert">
          {flash}
        </p>
      ) : null}
      {done ? (
        <p className="app-status" role="status">
          {done}
        </p>
      ) : null}
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action || view.addPerson ? (
        <div className="review-empty-actions">
          {view.action ? (
            <a className="app-button" href={view.action.href}>
              {view.action.label}
            </a>
          ) : null}
          {view.addPerson ? <QuickLead label={view.addPerson.label} className="btn line" /> : null}
        </div>
      ) : null}
      {view.acceptAll.length > 0 ? (
        <section aria-labelledby="accept-h">
          <h2 id="accept-h">Accept at once</h2>
          <ul className="app-list">
            {view.acceptAll.map((a) => (
              <li key={a.importId} className="app-card">
                <p>{a.sentence}</p>
                <form method="post" action="/api/review" className="auth-form">
                  <input type="hidden" name="importId" value={a.importId} />
                  <button type="submit" name="action" value="accept_all">
                    {a.buttonLabel}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.rows.length > 0 ? (
        <section aria-labelledby="items-h">
          <h2 id="items-h">Details to check</h2>
          <ul className="app-list">
            {view.rows.map((r) => (
              <li key={r.id} className="app-card">
                <h3>{r.reasonLabel}</h3>
                <p>
                  <StatusBadge kind={r.badge} />
                </p>
                <p>{r.detail}</p>
                {r.fact ? (
                  <p>
                    {r.fact.label}: {r.fact.value} ({r.fact.trusted ? "treated as true" : "not treated as true until you confirm it"}) {r.fact.simulated ? <Simulated /> : null}
                  </p>
                ) : null}
                {r.evidence ? (
                  <div>
                    <p className="app-muted">Evidence from the source:</p>
                    <blockquote>{r.evidence}</blockquote>
                  </div>
                ) : null}
                <p>From {r.importHref ? <a href={r.importHref}>{r.importLabel}</a> : r.importLabel}</p>
                <div className="review-actions">
                  {r.actions.confirm ? (
                    <form method="post" action="/api/review" className="auth-form">
                      <input type="hidden" name="itemId" value={r.id} />
                      <button type="submit" name="action" value="confirm">
                        Confirm
                      </button>
                    </form>
                  ) : null}
                  {r.actions.reject ? (
                    <form method="post" action="/api/review" className="auth-form">
                      <input type="hidden" name="itemId" value={r.id} />
                      <button type="submit" name="action" value="reject">
                        {r.actions.rejectLabel}
                      </button>
                    </form>
                  ) : null}
                </div>
                {r.actions.edit && r.fact ? (
                  <details>
                    <summary>Edit</summary>
                    <form method="post" action="/api/review" className="auth-form">
                      <input type="hidden" name="itemId" value={r.id} />
                      <label>
                        {r.fact.label}
                        <input name="value" defaultValue={r.fact.value} required maxLength={MAX_VALUE_CHARS} />
                      </label>
                      <button type="submit" name="action" value="edit">
                        Save and confirm
                      </button>
                    </form>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.duplicates.length > 0 ? (
        <section aria-labelledby="dupes-h">
          <h2 id="dupes-h">Possible duplicates</h2>
          <ul className="app-list">
            {view.duplicates.map((d) => (
              <li key={d.proposalId} className="app-card">
                <h3>{d.reasonLabel}</h3>
                <p>
                  <StatusBadge kind={d.badge} />
                </p>
                <p>{d.detail}</p>
                <p className="app-muted">Evidence: {d.evidence}</p>
                <div className="review-pair seam-rail seam">
                  {d.people.map((p, i) => (
                    <div key={i}>
                      <p>
                        <strong>{p.name}</strong>
                      </p>
                      {p.lines.length > 0 ? (
                        <ul>
                          {p.lines.map((l) => (
                            <li key={l}>{l}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
                <div className="review-actions">
                  <form method="post" action="/api/review" className="auth-form">
                    <input type="hidden" name="proposalId" value={d.proposalId} />
                    <button type="submit" name="action" value="merge">
                      Merge into one person
                    </button>
                  </form>
                  <form method="post" action="/api/review" className="auth-form">
                    <input type="hidden" name="proposalId" value={d.proposalId} />
                    <button type="submit" name="action" value="reject">
                      Keep as two people
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {view.matches.length > 0 ? (
        <section aria-labelledby="matches-h">
          <h2 id="matches-h">Possible matches</h2>
          <ul className="app-list">
            {view.matches.map((m) => (
              <li key={m.itemId} className="app-card">
                <h3>{m.reasonLabel}</h3>
                <p>
                  <StatusBadge kind={m.badge} />
                </p>
                <p>{m.detail}</p>
                <p className="app-muted">{m.held}</p>
                <div className="review-pair seam-rail seam">
                  {m.people.map((p, i) => (
                    <div key={i}>
                      <p className="app-muted">{p.role}</p>
                      <p>
                        <strong>{p.href ? <a href={p.href}>{p.name}</a> : p.name}</strong>
                      </p>
                      {p.lines.length > 0 ? (
                        <ul>
                          {p.lines.map((l) => (
                            <li key={l}>{l}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
                <div className="review-actions">
                  {m.sameLabel ? (
                    <form method="post" action="/api/review" className="auth-form">
                      <input type="hidden" name="itemId" value={m.itemId} />
                      <button type="submit" name="action" value="match_same">
                        {m.sameLabel}
                      </button>
                    </form>
                  ) : null}
                  <form method="post" action="/api/review" className="auth-form">
                    <input type="hidden" name="itemId" value={m.itemId} />
                    <button type="submit" name="action" value="match_keep">
                      {m.keepLabel}
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {merged.length > 0 ? (
        <section aria-labelledby="merged-h">
          <h2 id="merged-h">Merged</h2>
          <p className="app-muted">Every merge keeps both records, so it can be undone. Undone people are kept apart from then on.</p>
          <ul className="app-list">
            {merged.map((m) => (
              <li key={m.id} className="app-card">
                <h3>{m.title}</h3>
                <p>
                  {m.sentence} {m.value ? <span className="mono">{m.value}</span> : null}
                </p>
                <p className="app-muted">Merged on {m.at}.</p>
                {m.undoBlocked ? (
                  <p>{m.undoBlocked}</p>
                ) : (
                  <div className="review-actions">
                    <form method="post" action={`/api/people/${encodeURIComponent(m.personId)}/unstitch`} className="auth-form">
                      <input type="hidden" name="mergeId" value={m.id} />
                      <input type="hidden" name="back" value="/review" />
                      <button type="submit">Undo stitch / split source</button>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </AppPage>
  );
}
