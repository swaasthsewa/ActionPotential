// /events/[id]/cards/[batchId] (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; AC-R4.2a, AC-R4.2b, AC-R4.8): one card batch. Members.
//   * Not confirmed: the stored estimate (₹0 and Simulated when the Simulator reads the cards) and the confirm form with
//     "These people gave me their cards for a follow-up", unchecked by default. No card is read before the confirm.
//   * Confirmed: the progress, a no-script upload form for the photos still missing (up to FILES_PER_POST per post, posted to
//     the capture route so it keeps its body limit), and every card of the batch with where it stands and its review link.
// A sample batch (the demo copy's "Upload 12 sample cards") gets its photos from the App at the confirm, so it has no upload
// form. Logic: src/views/event-cards.ts.
// No loading.tsx sits above this page (the event pages keep theirs in route groups), so it renders without JavaScript.
import "../../../../../styles/pages/events-cards.css";
import { notFound } from "next/navigation";
import { sessionOrRedirect, workspaceTx } from "../../../../../src/web-data.ts";
import { logFailure } from "../../../../../src/web-log.ts";
import { AppPage } from "../../../../../components/shell/app-page.tsx";
import { Simulated } from "../../../../../components/shell.tsx";
import { loadWorkspaceContext } from "../../../../../src/modules/scheduler-jobs/pg-store.ts";
import { now } from "../../../../../src/platform/clock/index.ts";
import { siteEstimateBasis } from "../../../../../src/modules/cards/batch-site.ts";
import { loadCardBatch } from "../../../../../src/modules/cards/batch-pg.ts";
import { CARD_GIVEN_HINT, CARD_GIVEN_LABEL, FILES_PER_POST, cardsWord } from "../../../../../src/modules/cards/batch-words.ts";
import { batchFlash, batchPageView, cardsPath } from "../../../../../src/views/event-cards.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export default async function CardBatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; batchId: string }>;
  searchParams?: Promise<{ error?: string | string[]; done?: string | string[] }>;
}) {
  const session = await sessionOrRedirect();
  const { id, batchId } = await params;
  if (!UUID.test(id) || !UUID.test(batchId)) notFound();
  const q = (await searchParams) ?? {};
  const flash = batchFlash(first(q.error), first(q.done));
  const tx = await workspaceTx();
  let loaded: Awaited<ReturnType<typeof loadCardBatch>> | undefined;
  let mode: ReturnType<typeof siteEstimateBasis>["mode"] = "live";
  try {
    const ctx = await loadWorkspaceContext(tx.client, session.workspaceId);
    mode = siteEstimateBasis(now(ctx).toISOString().slice(0, 10)).mode;
    loaded = await loadCardBatch(tx.client, session.workspaceId, id, batchId);
  } catch (e) {
    logFailure("/events/[id]/cards/[batchId]", e);
  }
  // RLS scopes the read: another workspace's batch, or one of another event, is not found.
  if (loaded === null) notFound();
  if (loaded === undefined) {
    return (
      <AppPage kicker="Card batch" title="This batch could not be loaded right now" className="cards-page">
        <p role="alert" className="app-error">
          Nothing was changed. Try again in a moment.
        </p>
        <p>
          <a className="app-button" href={`/events/${id}/cards/${batchId}`}>
            Try again
          </a>
        </p>
      </AppPage>
    );
  }
  const { batch } = loaded;
  const view = batchPageView(batch, loaded.cards, mode);
  return (
    <AppPage
      kicker="Card batch"
      title={view.sentence}
      lede={`${batch.eventName}. ${view.basisLine}`}
      className="cards-page"
      actions={
        <a className="btn line" href={cardsPath(id)}>
          All batches for this event
        </a>
      }
      notice={
        flash ? (
          <p className={flash.tone === "error" ? "app-error" : "app-status"} role={flash.tone === "error" ? "alert" : "status"}>
            {flash.text}
          </p>
        ) : null
      }
    >
      <section className="card pad stack" aria-labelledby="cb-estimate-h">
        <h2 id="cb-estimate-h">Estimated AI cost</h2>
        <p className="cb-estimate-words">
          {view.estimate} {view.simulated ? <Simulated /> : null}
        </p>
        {view.state === "confirm" ? (
          <form method="post" action={view.confirmAction} className="stack">
            <div className="cb-given">
              <input id="cb-given-page" name="cardGiven" type="checkbox" value="yes" aria-describedby="cb-given-page-hint" />
              <label htmlFor="cb-given-page">{CARD_GIVEN_LABEL}</label>
            </div>
            <p id="cb-given-page-hint" className="small muted">
              {CARD_GIVEN_HINT}
            </p>
            <div>
              <button type="submit" className="btn primary">
                Confirm and read {cardsWord(batch.count)}
              </button>
            </div>
          </form>
        ) : null}
      </section>
      {view.state !== "confirm" ? (
        <section className="stack" aria-labelledby="cb-progress-h">
          <h2 id="cb-progress-h">Upload progress</h2>
          <progress className="cb-progress-bar" max={view.progress.max} value={view.progress.value} aria-label="Cards uploaded" />
          <p>{view.progress.text}</p>
          {view.state === "upload" && !view.sample ? (
            <form method="post" action={view.uploadAction} encType="multipart/form-data" className="card pad stack">
              <div className="field">
                <label htmlFor="cb-more">Add card photos (up to {FILES_PER_POST} at a time)</label>
                <input id="cb-more" name="image" type="file" multiple accept="image/jpeg,image/png" required aria-describedby="cb-more-hint" />
                <p id="cb-more-hint" className="small muted">
                  JPEG or PNG, up to 10 MB each and about 15 MB together. Each photo takes the next free place in this batch.
                </p>
              </div>
              <div>
                <button type="submit" className="btn line">
                  Upload these photos
                </button>
              </div>
            </form>
          ) : null}
          {view.waiting > 0 ? <p className="small muted">{view.waiting === 1 ? "1 card is still being read." : `${view.waiting} cards are still being read.`} Reload this page to see them when they are done.</p> : null}
        </section>
      ) : null}
      {view.cards.length > 0 ? (
        <section aria-labelledby="cb-cards-h">
          <h2 id="cb-cards-h">Cards in this batch</h2>
          <ul className="app-list">
            {view.cards.map((c) => (
              <li key={c.id} className="app-card">
                <h3>
                  {c.label} {c.simulated ? <Simulated /> : null}
                </h3>
                <p className="app-status">{c.status}</p>
                <p>
                  <a href={c.href}>Review this card</a>
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p>
        <a href={view.backHref}>Back to the event</a>
      </p>
    </AppPage>
  );
}
