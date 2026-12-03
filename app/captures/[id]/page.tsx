// /captures/[id] (task 21.1, AC-R4.4, AC-R4.5, AC-R34.13): card review for one Expo_Mode capture. Members of the workspace
// only. The photo is on the left and the fields on the right; focusing a field outlines where it was read. Confirm saves the
// corrected fields and deletes the photo. Since CR-01 task 26.1 the card is the shared X-ray (components/cards/card-xray.tsx):
// once the seven-day purge took the photo (CR1-R34.4) the card is drawn from what was read and can still be confirmed. UNVERIFIED under Next.js; the logic is captureReviewPage in src/views/card-review.ts.
// A Badge QR capture (CR-01 task 50.2) has no photo: the card is drawn and each detail is marked "From the badge QR". A voice
// note's text is the booth note, labelled Simulated when the speech Simulator made it (CR-01 task 50.3).
// The booth note can be edited here after sync (CR-01 task 40.2; CR1-R15.2, CR-U08): a plain form posting to
// /api/captures/[id]/note, which writes the note and one masked audit row. Its flash is a fixed ?note=<code> (capture-note.ts).
// CR-02 W1-E5 (CR2-R12.5, CR2-P5): a capture kept because no name could be read shows its photo and a form for the name (an
// adult's also for the phone and email that were read; a minor's the name only), and "Remove this card". Both post to
// /api/captures/[id]/review, which deletes the photo.
// CR-02 W2-E9 (CR2-R32.1): on the V1 shell. The h1 reads "Card review: Review this card" (with the Simulated label when a
// Simulator read the card), and the card's status sentence is the lede (.ap-page-lede).
// CR-02 W3-E11 (CR2-R43.1): a two-sided card's photo shows the front above the back, and "Front and back" lists the details
// read from the back and any back value the front's won over; a name in Devanagari or Tamil is shown as written with its Latin
// form (TWO_SIDED_WORDS in src/views/card-review.ts).
// CR-02 W2-E7 (CR2-R23.1, CR2-P6): after the visitor answered through the QR linked to this card, "The visitor's own answer"
// says when, the receipts recorded with this card and the drafts their answer made (src/views/capture-visitor-answer.ts).
import "../../../components/review-screens.css";
import "../../../styles/pages/capture-review.css";
import { Fragment } from "react";
import { notFound } from "next/navigation";
import { dataPool, sessionOrRedirect } from "../../../src/web-data.ts";
import { createPgTx } from "../../../src/platform/tenancy/pg-tx.ts";
import { loadCaptureForReview } from "../../../src/modules/capture/pg-store.ts";
import { captureReviewPage, cardReviewErrorMessage, TWO_SIDED_WORDS, type CaptureReviewPage } from "../../../src/views/card-review.ts";
import { logFailure } from "../../../src/web-log.ts";
import { Simulated } from "../../../components/shell.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { CardXray } from "../../../components/cards/card-xray.tsx";
import { PHOTO_PURGE_NOTE } from "../../../src/views/card-xray.ts";
import { captureNoteFlash, MAX_NOTE_CHARS } from "../../../src/views/capture-note.ts";
import { VOICE_WORDS } from "../../../src/modules/capture/voice-note.ts";
import { captureVisitorAnswer } from "../../../src/modules/capture/handshake-pg.ts";
import { visitorAnswerView, type VisitorAnswerView } from "../../../src/views/capture-visitor-answer.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CaptureReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string | string[]; note?: string | string[] }>;
}) {
  const session = await sessionOrRedirect();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const q = await searchParams;
  const flash = cardReviewErrorMessage(Array.isArray(q?.error) ? q?.error[0] : q?.error);
  const noteFlash = captureNoteFlash(Array.isArray(q?.note) ? q?.note[0] : q?.note);
  let loaded: Awaited<ReturnType<typeof loadCaptureForReview>> | undefined;
  let answer: VisitorAnswerView | null = null;
  try {
    const client = createPgTx(await dataPool()).client;
    loaded = await loadCaptureForReview(client, session.workspaceId, id);
    // The visitor's own answer never stops the card from showing.
    if (loaded) {
      answer = visitorAnswerView(
        await captureVisitorAnswer(client, session.workspaceId, id).catch((e: unknown) => {
          logFailure("/captures/[id] visitor answer", e);
          return null;
        }),
      );
    }
  } catch (e) {
    logFailure("/captures/[id]", e);
  }
  // RLS scopes the read: a capture of another workspace is not found.
  if (loaded === null) notFound();
  const view: CaptureReviewPage = loaded === undefined ? captureReviewPage({ ok: false }) : captureReviewPage({ ok: true, capture: loaded });
  return (
    <AppPage
      kicker="Card review"
      title={
        <>
          Review this card {view.state === "ready" && view.simulated ? <Simulated /> : null}
        </>
      }
      lede={view.sentence}
      className="capture-review-page"
      notice={
        flash ? (
          <p className="app-error" role="alert">
            {flash}
          </p>
        ) : null
      }
    >
      {view.state === "error" ? (
        <a className="app-button" href={`/captures/${id}`}>
          Try again
        </a>
      ) : null}
      {view.state === "ready" ? (
        <>
          {view.source === "badge_qr" ? null : <p className="app-muted">{PHOTO_PURGE_NOTE}</p>}
          <CardXray captureId={id} card={view.card} fields={{}} imageSrc={view.imageSrc} simulated={view.simulated} mode="review" source={view.source} />
          {view.sides === 2 || view.nameLatin ? (
            <section className="card pad stack capture-sides" aria-labelledby="capture-sides-h">
              <h2 id="capture-sides-h">{view.sides === 2 ? "Front and back" : "Name in Latin letters"}</h2>
              {view.sides === 2 && view.imageSrc ? <p>{TWO_SIDED_WORDS.photo}</p> : null}
              <dl className="cr-saved">
                {view.nameLatin && view.card.name ? (
                  <>
                    <dt>Name as written</dt>
                    <dd>{view.card.name.value}</dd>
                    <dt>Name in Latin letters</dt>
                    <dd className="capture-name-latin">{view.nameLatin}</dd>
                  </>
                ) : null}
                {view.fromBack.length > 0 ? (
                  <>
                    <dt>Read from the back</dt>
                    <dd>{view.fromBack.join(", ")}</dd>
                  </>
                ) : null}
              </dl>
              {view.nameLatin ? <p className="small muted">{TWO_SIDED_WORDS.nameLatinNote}</p> : null}
              {view.setAside.length > 0 ? (
                <>
                  <p className="small">{TWO_SIDED_WORDS.setAside}</p>
                  <ul aria-label="Also on the back">
                    {view.setAside.map((a) => (
                      <li key={`${a.label}:${a.value}`}>
                        {a.label}: {a.value}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
      {view.state === "name" ? (
        <section className="card pad capture-nameless" aria-labelledby="nameless-h">
          <h2 id="nameless-h">{view.minor ? "Type the name of this under-18 visitor" : "Type the name on this card"}</h2>
          {view.imageSrc ? <img className="capture-nameless-img" src={view.imageSrc} alt="The card photo, kept until this review" /> : null}
          {view.imageSrc && view.sides === 2 ? <p className="small muted">{TWO_SIDED_WORDS.photo}</p> : null}
          <form method="post" action={view.action} className="stack">
            <input type="hidden" name="action" value="name" />
            <div className="field">
              <label htmlFor="nameless-name">Name</label>
              <input id="nameless-name" name="name" type="text" required maxLength={300} autoComplete="off" />
            </div>
            {view.read ? (
              <>
                <div className="field">
                  <label htmlFor="nameless-phone">Phone number</label>
                  <input id="nameless-phone" name="phone" type="tel" maxLength={300} autoComplete="off" defaultValue={view.read.phone} aria-describedby="nameless-contact-hint" />
                </div>
                <div className="field">
                  <label htmlFor="nameless-email">Email address</label>
                  <input id="nameless-email" name="email" type="email" maxLength={300} autoComplete="off" defaultValue={view.read.email} aria-describedby="nameless-contact-hint" />
                </div>
                <p id="nameless-contact-hint" className="small muted">
                  A phone number or an email address is needed. With both, what they agreed to at the booth is recorded for each.
                </p>
              </>
            ) : (
              <p className="small muted">No phone, email or other details are kept for a visitor under 18. A guardian is asked instead.</p>
            )}
            <div className="capture-nameless-actions">
              <button type="submit" className="btn primary">
                Save the name and delete the photo
              </button>
            </div>
          </form>
          <form method="post" action={view.action}>
            <input type="hidden" name="action" value="remove" />
            <button type="submit" className="btn line">
              Remove this card
            </button>
          </form>
        </section>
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
      {answer ? (
        <section id="visitor-answer" className="card pad stack capture-visitor-answer" aria-labelledby="visitor-answer-h">
          <h2 id="visitor-answer-h">{answer.heading}</h2>
          <p>{answer.line}</p>
          {answer.receipts.length > 0 ? (
            <ul>
              {answer.receipts.map((r) => (
                <li key={r.key}>{r.text}</li>
              ))}
            </ul>
          ) : null}
          {answer.drafts.length > 0 ? (
            <ul aria-label="Drafts from their answer">
              {answer.drafts.map((d) => (
                <li key={d.key}>{d.text}</li>
              ))}
            </ul>
          ) : null}
          {answer.deskHref ? (
            <p>
              <a href={answer.deskHref}>Open the Approval desk</a>
            </p>
          ) : null}
        </section>
      ) : null}
      {loaded ? (
        <section id="capture-note" className="card pad stack capture-note" aria-labelledby="capture-note-h">
          <h2 id="capture-note-h">Booth note {loaded.note !== null && loaded.noteSimulated ? <Simulated /> : null}</h2>
          {loaded.voiceStatus && loaded.voiceStatus !== "done" ? <p className="small muted">{VOICE_WORDS[loaded.voiceStatus]}</p> : null}
          {loaded.voiceStatus === "done" ? <p className="small muted">The voice note was turned into this text, and the recording was deleted.</p> : null}
          {noteFlash ? (
            <p className={noteFlash.tone === "error" ? "app-error" : "small"} role={noteFlash.tone === "error" ? "alert" : "status"}>
              {noteFlash.text}
            </p>
          ) : null}
          <form method="post" action={`/api/captures/${id}/note`} className="stack">
            <div className="field">
              <label htmlFor="capture-note-text">Note for this card</label>
              <textarea id="capture-note-text" name="note" rows={3} maxLength={MAX_NOTE_CHARS} defaultValue={loaded.note ?? ""} aria-describedby="capture-note-hint" />
            </div>
            <p id="capture-note-hint" className="small muted">
              Only your team sees this note. Clear it and save to remove it. The change is recorded in the audit log without the note itself.
            </p>
            <div>
              <button type="submit" className="btn line">
                Save note
              </button>
            </div>
          </form>
        </section>
      ) : null}
      {view.backHref ? (
        <p>
          <a href={view.backHref}>Back to the event</a>
        </p>
      ) : null}
    </AppPage>
  );
}
