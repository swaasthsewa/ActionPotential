// /people/new (CR-02 W2-C4; CR2-R20.1 to CR2-R20.3): the quick lead on its own page, for a browser without script and for the
// palette, and the result of every quick lead (POST /api/people/new answers 303 here with fixed codes). The form is the
// drawer's (components/quick-lead/quick-lead-form.tsx), with the name focused. The result names the person, says what was
// recorded, links to Review for a possible match, and for "Ask them to scan the booth QR" shows the event's booth QR (or how
// to open one when no event is on). UNVERIFIED: Next.js is not installed here; the words are in src/views/people-new.ts.
import "../../../styles/pages/people.css";
import "../../../components/quick-lead/quick-lead.css";
import { logFailure } from "../../../src/web-log.ts";
import { appBaseUrl, eventStore, masterKey, sessionOrRedirect, workspaceClient } from "../../../src/web-data.ts";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { BoothQrImage } from "../../../components/booth-qr-image.tsx";
import { QuickLeadForm } from "../../../components/quick-lead/quick-lead-form.tsx";
import { activePersonName } from "../../../src/views/people-store.ts";
import { visitorQrFor } from "../../../src/views/events.ts";
import { QR_WORDS, QUICK_LEAD_LEDE, QUICK_LEAD_TITLE, quickLeadDoneView, quickLeadErrorMessage, type QuickLeadQuery } from "../../../src/views/people-new.ts";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewPersonPage({ searchParams }: { searchParams?: Promise<Query> }) {
  const session = await sessionOrRedirect();
  const sp = (await searchParams) ?? {};
  const q: QuickLeadQuery = { done: one(sp.done), person: one(sp.person), method: one(sp.method), match: one(sp.match), draft: one(sp.draft), event: one(sp.event) };
  const error = quickLeadErrorMessage(one(sp.error));
  const eventParam = one(sp.event);
  const formEvent = !q.done && eventParam && UUID.test(eventParam) ? eventParam.toLowerCase() : null;

  let name: string | null = null;
  if (q.done === "added" && q.person) {
    try {
      name = await activePersonName(await workspaceClient(), session.workspaceId, q.person);
    } catch (e) {
      logFailure("/people/new name", e);
    }
  }
  const done = quickLeadDoneView(q, name);

  let qr: { size: number; path: string; url: string; eventName: string } | null = null;
  if (done?.qr === "show" && q.event) {
    try {
      const event = await (await eventStore()).get(session.workspaceId, q.event);
      const code = event ? visitorQrFor(appBaseUrl(), masterKey(), session.workspaceId, event.id) : null;
      if (event && code) qr = { ...code, eventName: event.name };
    } catch (e) {
      logFailure("/people/new booth QR", e);
    }
  }

  return (
    <AppPage
      kicker="People"
      title={done ? done.heading : QUICK_LEAD_TITLE}
      lede={done ? null : QUICK_LEAD_LEDE}
      className="people-new-page"
      actions={
        <a className="btn line" href="/people">
          Back to People
        </a>
      }
      notice={
        error ? (
          <p className="card pad tint-coral people-notice" role="alert">
            {error}
          </p>
        ) : null
      }
    >
      {done ? (
        <section className="card pad quick-lead-done" aria-labelledby="quick-lead-done-h">
          <h2 id="quick-lead-done-h" className="visually-hidden">
            What was saved
          </h2>
          {done.lines.map((l) => (
            <p key={l} role="status">
              {l}
            </p>
          ))}
          {done.draft ? (
            <p>
              {done.draft.text} {done.draft.href ? <a href={done.draft.href}>Open the Approval desk</a> : null}
            </p>
          ) : null}
          {done.qr === "show" && qr ? (
            <figure className="quick-lead-qr">
              <BoothQrImage className="quick-lead-qr-img" size={qr.size} path={qr.path} label={QR_WORDS.label} />
              <figcaption>
                <strong>{QR_WORDS.heading}</strong>: {qr.eventName}
              </figcaption>
            </figure>
          ) : null}
          {done.qr === "open_event" || (done.qr === "show" && !qr) ? (
            <p>
              {QR_WORDS.openEvent} <a href="/events">{QR_WORDS.openEventLink}</a>
            </p>
          ) : null}
          <div className="quick-lead-actions">
            {name ? (
              <a className="btn primary" href={done.personHref}>
                Open {name}
              </a>
            ) : null}
            {done.review ? (
              <a className="btn line" href={done.review.href}>
                {done.review.label}
              </a>
            ) : null}
            <a className="btn line" href={done.addAnother.href}>
              {done.addAnother.label}
            </a>
          </div>
        </section>
      ) : (
        <section className="card pad" aria-label={QUICK_LEAD_TITLE}>
          <QuickLeadForm idPrefix="people-new" eventId={formEvent} autoFocus />
        </section>
      )}
    </AppPage>
  );
}
