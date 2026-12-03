// /events/[id] (task 15.1, AC-R2.2a, AC-R2.2b): the event, its booth address and a printable A5 poster. UNVERIFIED under Next.js.
// The poster draws the Booth_QR as an inline SVG (attributes and classes only, no style attribute) above the booth address;
// components/booth-qr-image.tsx draws it, as a client module, so no part of the SVG is streamed in later (no-inline-style.test.ts).
// The post-event recap (CR-01 task 40.2; CR1-R43.3 to CR1-R43.5, OD-Q = A, OD-S = A) shows the measured booth numbers
// (src/views/event-recap.ts), "Copy visitor link" (the booth form link, never a receipt token) and the standee QR: the same
// Booth_QR, black on white, for a tablet or a lock screen. Printing the page still prints only the A5 poster.
// CR-02 W1-E1 (CR2-R12.1): the summary counts the not-asked captures with an "Ask via QR" action, which goes to the standee QR
// (id visitor-qr). W1-E5 (CR2-R12.5): a card kept for review because no name was read is listed as such.
import "../../../styles/pages/expo.css";
import { notFound } from "next/navigation";
import { sessionOrRedirect, eventStore, settingsStore, masterKey, appBaseUrl, listCaptures, eventRecapFor } from "../../../src/web-data.ts";
import { eventDetailView } from "../../../src/views/events.ts";
import { eventCapturesView, VISITOR_QR_ANCHOR } from "../../../src/views/event-captures.ts";
import { boothPath, recapMetrics, STANDEE_NOTE, standeeTitle, type RecapMetricView } from "../../../src/views/event-recap.ts";
import { logFailure } from "../../../src/web-log.ts";
import { PageSummary, Simulated } from "../../../components/shell.tsx";
import { BoothQrImage } from "../../../components/booth-qr-image.tsx";
import { CopyVisitorLink } from "../../../components/expo/copy-visitor-link.tsx";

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
  let metrics: RecapMetricView[] | null = null;
  try {
    metrics = recapMetrics(await eventRecapFor(session.workspaceId, id));
  } catch (e) {
    logFailure("/events/[id] recap", e);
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
            {caps.notAsked ? (
              <p className="app-status event-not-asked">
                {caps.notAsked.sentence}{" "}
                <a className="app-button" href={caps.notAsked.action.href}>
                  {caps.notAsked.action.label}
                </a>
              </p>
            ) : null}
          </>
        ) : (
          <p role="alert" className="app-error">
            The captures could not be loaded right now. Nothing was changed.
          </p>
        )}
      </section>
      <section className="card pad-lg recap" aria-labelledby="recap-h">
        <div className="flex-between recap-head">
          <div>
            <p className="kicker">Post-event recap</p>
            <h2 id="recap-h">Booth numbers and the printable or lock-screen QR</h2>
          </div>
          <CopyVisitorLink link={p.url} />
        </div>
        {metrics ? (
          <ul className="grid3 recap-metrics" aria-label="Booth numbers">
            {metrics.map((m) => (
              <li key={m.id} className="card pad tint-bg2 kpi recap-metric">
                <p className={`kpi-value ${m.measured ? (m.tone === "leaf" ? "recap-leaf" : m.tone === "coral" ? "recap-coral" : "") : "recap-none"}`}>{m.value}</p>
                <p className="kpi-label">{m.label}</p>
                {m.detail ? <p className="recap-detail">{m.detail}</p> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p role="alert" className="app-error">
            The booth numbers could not be loaded right now. Nothing was changed.
          </p>
        )}
        {p.qrImage ? (
          <figure id={VISITOR_QR_ANCHOR} className="standee-qr" aria-labelledby="standee-h" tabIndex={-1}>
            <p id="standee-h" className="standee-title">
              {standeeTitle(settings.name)}
            </p>
            <p className="standee-note">{STANDEE_NOTE}</p>
            <BoothQrImage className="standee-qr-img" size={p.qrImage.size} path={p.qrImage.path} label="Standee QR code that opens the booth form at the address printed below it" />
            <figcaption className="standee-path">
              <span className="visually-hidden">Booth form address: </span>
              {p.url}
            </figcaption>
          </figure>
        ) : null}
        <p className="small muted">
          Copy visitor link copies this booth form address ({boothPath(p.url)}), never a visitor&apos;s receipt link.
        </p>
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
                {c.note ? (
                  <p>
                    Note: {c.note} {c.noteSimulated ? <Simulated /> : null}
                  </p>
                ) : null}
                {c.voiceLine ? <p className="app-muted">{c.voiceLine}</p> : null}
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
        {p.qrImage ? <BoothQrImage size={p.qrImage.size} path={p.qrImage.path} label={p.qrLabel} /> : null}
        <p className="poster-url">{p.url}</p>
        <h3>{p.noticeHeading}</h3>
        <p>{p.noticeText}</p>
        <p>{p.grievanceLine}</p>
        <p className="app-muted">{p.legal}</p>
      </article>
    </main>
  );
}
