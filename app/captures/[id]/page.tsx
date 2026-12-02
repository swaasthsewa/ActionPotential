// /captures/[id] (task 21.1, AC-R4.4, AC-R4.5, AC-R34.13): card review for one Expo_Mode capture. Members of the workspace
// only. The photo is on the left and the fields on the right; focusing a field outlines where it was read. Confirm saves the
// corrected fields and deletes the photo. Since CR-01 task 26.1 the card is the shared X-ray (components/cards/card-xray.tsx):
// once the seven-day purge took the photo (CR1-R34.4) the card is drawn from what was read and can still be confirmed. UNVERIFIED under Next.js; the logic is captureReviewPage in src/views/card-review.ts.
import "../../../components/review-screens.css";
import { Fragment } from "react";
import { notFound } from "next/navigation";
import { dataPool, sessionOrRedirect } from "../../../src/web-data.ts";
import { createPgTx } from "../../../src/platform/tenancy/pg-tx.ts";
import { loadCaptureForReview } from "../../../src/modules/capture/pg-store.ts";
import { captureReviewPage, cardReviewErrorMessage, type CaptureReviewPage } from "../../../src/views/card-review.ts";
import { logFailure } from "../../../src/web-log.ts";
import { Simulated } from "../../../components/shell.tsx";
import { CardXray } from "../../../components/cards/card-xray.tsx";
import { PHOTO_PURGE_NOTE } from "../../../src/views/card-xray.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CaptureReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string | string[] }>;
}) {
  const session = await sessionOrRedirect();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const q = await searchParams;
  const flash = cardReviewErrorMessage(Array.isArray(q?.error) ? q?.error[0] : q?.error);
  let loaded: Awaited<ReturnType<typeof loadCaptureForReview>> | undefined;
  try {
    loaded = await loadCaptureForReview(createPgTx(await dataPool()).client, session.workspaceId, id);
  } catch (e) {
    logFailure("/captures/[id]", e);
  }
  // RLS scopes the read: a capture of another workspace is not found.
  if (loaded === null) notFound();
  const view: CaptureReviewPage = loaded === undefined ? captureReviewPage({ ok: false }) : captureReviewPage({ ok: true, capture: loaded });
  return (
    <main className="app-page">
      <h1>Review this card {view.state === "ready" && view.simulated ? <Simulated /> : null}</h1>
      <p className="app-lede">{view.sentence}</p>
      {flash ? (
        <p className="app-error" role="alert">
          {flash}
        </p>
      ) : null}
      {view.state === "error" ? (
        <a className="app-button" href={`/captures/${id}`}>
          Try again
        </a>
      ) : null}
      {view.state === "ready" ? (
        <>
          <p className="app-muted">{PHOTO_PURGE_NOTE}</p>
          <CardXray captureId={id} card={view.card} fields={{}} imageSrc={view.imageSrc} simulated={view.simulated} mode="review" />
        </>
      ) : null}
      {view.state === "confirmed" ? (
        view.lines.length > 0 ? (
          <dl className="cr-saved">
            {view.lines.map((l) => (
              <Fragment key={l.label}>
                <dt>{l.label}</dt>
                <dd>{l.value}</dd>
              </Fragment>
            ))}
          </dl>
        ) : (
          <p>No details were kept for this card.</p>
        )
      ) : null}
      {view.backHref ? (
        <p>
          <a href={view.backHref}>Back to the event</a>
        </p>
      ) : null}
    </main>
  );
}
