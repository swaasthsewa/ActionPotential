// /events/[id] (task 15.1, AC-R2.2a, AC-R2.2b): the event, its booth address and a printable A5 poster. UNVERIFIED under Next.js.
// The poster draws the Booth_QR as an inline SVG (attributes and classes only, no style attribute) above the booth address.
import { notFound } from "next/navigation";
import { sessionOrRedirect, eventStore, settingsStore, masterKey, appBaseUrl, listCaptures } from "../../../src/web-data.ts";
import { eventDetailView } from "../../../src/views/events.ts";
import { eventCapturesView } from "../../../src/views/event-captures.ts";
import { logFailure } from "../../../src/web-log.ts";
import { LegalBanner, PageSummary, Simulated } from "../../../components/shell.tsx";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await sessionOrRedirect();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const row = await (await eventStore()).get(session.workspaceId, id);
  const settings = await (await settingsStore()).get(session.workspaceId);
  if (!row || !settings) notFound();
  const view = eventDetailView(row, settings, appBaseUrl(), masterKey(), session.workspaceId);
  const p = view.poster;
  let caps: ReturnType<typeof eventCapturesView> | null = null;
  try {
    caps = eventCapturesView(await listCaptures(session.workspaceId, id));
  } catch (e) {
    logFailure("/events/[id] captures", e);
  }
  return (
    <main className="app-page">
      <h1>{view.event.name}</h1>
      <PageSummary sentence={`${view.event.kindLabel}. ${view.event.when}.`} fallback="Event." />
      <p>
        <a className="app-button" href={`/capture/${view.event.id}`}>
          Open Expo Mode
        </a>
      </p>
      <section aria-labelledby="summary-h">
        <h2 id="summary-h">Event summary</h2>
        {caps ? (
          <>
            <p>{caps.sentence}</p>
            {caps.gaps.length > 0 ? (
              <ul>
                {caps.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p role="alert" className="app-error">
            The captures could not be loaded right now. Nothing was changed.
          </p>
        )}
      </section>
      {caps && caps.rows.length > 0 ? (
        <section aria-labelledby="captures-h">
          <h2 id="captures-h">Captured cards</h2>
          <ul className="app-list">
            {caps.rows.map((c) => (
              <li key={c.id} className="app-card">
                <h3>
                  {c.personHref ? <a href={c.personHref}>{c.title}</a> : c.title} {c.simulated ? <Simulated /> : null}
                </h3>
                <p className="app-status">
                  {c.tagLabel}. {c.statusWord}.
                </p>
                <p>{c.agreementLabel}</p>
                {c.lines.length > 0 ? (
                  <ul>
                    {c.lines.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                ) : null}
                {c.note ? <p>Note: {c.note}</p> : null}
                <p>
                  <a href={`/captures/${encodeURIComponent(c.id)}`}>Review this card</a>
                </p>
                <p className="app-muted">{c.when} UTC</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="app-muted">Print this page to get an A5 poster for your booth.</p>
      <article className="poster" aria-label="Booth poster">
        <h2 className="poster-title">{p.heading}</h2>
        {p.venue ? <p>{p.venue}</p> : null}
        <p>{p.callToAction}</p>
        {p.qrImage ? (
          <svg
            className="poster-qr"
            viewBox={`0 0 ${p.qrImage.size} ${p.qrImage.size}`}
            role="img"
            aria-label={p.qrLabel}
            shapeRendering="crispEdges"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect className="poster-qr-light" x="0" y="0" width={p.qrImage.size} height={p.qrImage.size} />
            <path className="poster-qr-dark" d={p.qrImage.path} />
          </svg>
        ) : null}
        <p className="poster-url">{p.url}</p>
        <h3>{p.noticeHeading}</h3>
        <p>{p.noticeText}</p>
        <p>{p.grievanceLine}</p>
        <p className="app-muted">{p.legal}</p>
      </article>
      <LegalBanner />
    </main>
  );
}
