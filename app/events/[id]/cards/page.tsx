// /events/[id]/cards (CR-02 task W2-E6; CR2-R22.1, CR2-R22.2; AC-R4.1, AC-R4.2a, AC-R4.2b, AC-R4.8): upload a batch of up to
// 200 business cards for an event. Members (owner and staff), as Expo Mode is. The upload island (components/expo/
// card-batch-upload.tsx) takes the photos, shows the estimated AI cost and the card_given question, and sends each photo on
// its own after the confirm. Without JavaScript the form below starts a batch by its number of cards; the batch page then
// shows the estimate and the confirm, and takes the photos a few per post. The event's earlier batches are listed. A college
// fair refuses batches: every visitor there answers "Are you 18 or older?" at the booth. Logic: src/views/event-cards.ts.
// No loading.tsx sits above this page (the event pages keep theirs in route groups), so it renders without JavaScript.
import "../../../../styles/pages/events-cards.css";
import { notFound } from "next/navigation";
import { eventStore, sessionOrRedirect, workspaceTx } from "../../../../src/web-data.ts";
import { logFailure } from "../../../../src/web-log.ts";
import { AppPage } from "../../../../components/shell/app-page.tsx";
import { CardBatchUpload } from "../../../../components/expo/card-batch-upload.tsx";
import { loadWorkspaceContext } from "../../../../src/modules/scheduler-jobs/pg-store.ts";
import { now } from "../../../../src/platform/clock/index.ts";
import { siteEstimateBasis } from "../../../../src/modules/cards/batch-site.ts";
import { listCardBatches, type CardBatch } from "../../../../src/modules/cards/batch-pg.ts";
import { MAX_BATCH_CARDS } from "../../../../src/modules/cards/batch-words.ts";
import { asksAge } from "../../../../src/views/events.ts";
import { BATCH_ERRORS, BATCH_INTRO, BATCH_TAG_NOTE, batchFlash, batchListView, createPath } from "../../../../src/views/event-cards.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export default async function CardBatchStartPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string | string[]; done?: string | string[] }>;
}) {
  const session = await sessionOrRedirect();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const row = await (await eventStore()).get(session.workspaceId, id);
  if (!row) notFound();
  const q = (await searchParams) ?? {};
  const flash = batchFlash(first(q.error), first(q.done));
  const fair = asksAge(row.kind);
  const tx = await workspaceTx();
  const ctx = await loadWorkspaceContext(tx.client, session.workspaceId);
  const basis = siteEstimateBasis(now(ctx).toISOString().slice(0, 10));
  let batches: CardBatch[] | null = null;
  try {
    batches = await listCardBatches(tx.client, session.workspaceId, id);
  } catch (e) {
    logFailure("/events/[id]/cards batches", e);
  }
  const items = batches ? batchListView(batches) : null;
  return (
    <AppPage
      kicker="Card batch"
      title={`Upload business cards for ${row.name}`}
      lede={BATCH_INTRO}
      className="cards-page"
      actions={
        <a className="btn line" href={`/events/${id}`}>
          Back to the event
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
      {fair ? (
        <p role="alert" className="app-error">
          {BATCH_ERRORS.college_fair}
        </p>
      ) : (
        <>
          <CardBatchUpload eventId={id} basis={basis} createAction={createPath(id)} />
          <section className="card pad stack cb-nojs" aria-labelledby="cb-count-h">
            <h2 id="cb-count-h">Or start with the number of cards</h2>
            <p className="small muted">For a browser without JavaScript: you see the estimate and confirm it on the next page, then add the photos a few at a time.</p>
            <form method="post" action={createPath(id)} className="stack">
              <div className="field">
                <label htmlFor="cb-count">How many cards are in this batch</label>
                <input id="cb-count" name="count" type="number" inputMode="numeric" min={1} max={MAX_BATCH_CARDS} required aria-describedby="cb-count-hint" />
                <p id="cb-count-hint" className="small muted">
                  A whole number from 1 to {MAX_BATCH_CARDS}.
                </p>
              </div>
              <div>
                <button type="submit" className="btn line">
                  See the estimate
                </button>
              </div>
            </form>
          </section>
        </>
      )}
      <p className="small muted">{BATCH_TAG_NOTE}</p>
      <section aria-labelledby="cb-list-h" className="stack">
        <h2 id="cb-list-h">Batches for this event</h2>
        {items === null ? (
          <p role="alert" className="app-error">
            The batches could not be loaded right now. Nothing was changed.
          </p>
        ) : items.length === 0 ? (
          <p>No batches yet.</p>
        ) : (
          <ul className="app-list">
            {items.map((b) => (
              <li key={b.id} className="app-card">
                <a href={b.href}>{b.title}</a>
                <p className="app-muted">{b.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </AppPage>
  );
}
