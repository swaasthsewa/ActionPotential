// /events/[id] (task 15.1, AC-R2.2a, AC-R2.2b): the event, its booth address and a printable A5 poster. UNVERIFIED under Next.js.
// The poster draws the Booth_QR as an inline SVG (attributes and classes only, no style attribute) above the booth address;
// components/booth-qr-image.tsx draws it, as a client module, so no part of the SVG is streamed in later (no-inline-style.test.ts).
// The post-event recap (CR-01 task 40.2; CR1-R43.3 to CR1-R43.5, OD-Q = A, OD-S = A) shows the measured booth numbers
// (src/views/event-recap.ts), "Copy visitor link" (the booth form link, never a receipt token) and the standee QR: the same
// Booth_QR, black on white, for a tablet or a lock screen. Printing the page still prints only the A5 poster.
// CR-02 W1-E1 (CR2-R12.1): the summary counts the not-asked captures with an "Ask via QR" action, which goes to the standee QR
// (id visitor-qr). W1-E5 (CR2-R12.5): a card kept for review because no name was read is listed as such.
// CR-02 W2-E9 (CR2-R32.1): the page is on the V1 shell (AppPage: kicker "Event", the event's name, its kind and dates), with
// "Open Expo Mode" and "Upload a card batch" (W2-E6, /events/[id]/cards) in the head's actions. W2-E8 (CR2-R24.1): the owner
// also sees the staff attribution (captures, consent rate, drafts approved per member) and the event's quoted pipeline
// (staffRecapView in src/views/event-recap.ts); staff see the booth recap as before.
import "../../../../styles/pages/expo.css";
import { notFound } from "next/navigation";
import { sessionOrRedirect, eventStore, settingsStore, masterKey, appBaseUrl, listCaptures, eventRecapFor, workspaceClient } from "../../../../src/web-data.ts";
import { eventDetailView } from "../../../../src/views/events.ts";
import { eventCapturesView, VISITOR_QR_ANCHOR } from "../../../../src/views/event-captures.ts";
import { boothPath, recapMetrics, STANDEE_NOTE, standeeTitle, staffRecapView, type RecapMetricView, type StaffRecapView } from "../../../../src/views/event-recap.ts";
import { loadStaffRecap } from "../../../../src/views/event-recap-store.ts";
import { cardsPath } from "../../../../src/views/event-cards.ts";
import { AppPage } from "../../../../components/shell/app-page.tsx";
import { logFailure } from "../../../../src/web-log.ts";
import { Simulated } from "../../../../components/shell.tsx";
import { BoothQrImage } from "../../../../components/booth-qr-image.tsx";
import { CopyVisitorLink } from "../../../../components/expo/copy-visitor-link.tsx";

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
  // CR2-R24.1: only the owner reads the staff attribution; staff see the booth recap only.
  let staff: StaffRecapView | null = null;
  let staffFailed = false;
  if (session.role === "owner") {
    try {
      staff = staffRecapView(await loadStaffRecap(await workspaceClient(), session.workspaceId, id));
    } catch (e) {
      staffFailed = true;
      logFailure("/events/[id] staff recap", e);
    }
  }
  return (
    <AppPage
      kicker="Event"
      title={view.event.name}
      lede={`${view.event.kindLabel}. ${view.event.when}.`}
      actions={
        <>
          <a className="app-button" href={`/capture/${view.event.id}`}>
            Open Expo Mode
          </a>
          <a className="btn line" href={cardsPath(view.event.id)}>
            Upload a card batch
          </a>
        </>
      }
    >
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
      {session.role === "owner" ? (
        <section className="card pad stack staff-recap" aria-labelledby="staff-h">
          <div>
            <p className="kicker">Owner only</p>
            <h2 id="staff-h">Staff and quoted pipeline</h2>
          </div>
          {/* CR2-R28.2 (W2-H4): the printable event packet. */}
          <a className="btn line" href={`/exports/event/${id}`}>
            Print the event packet
          </a>
          {staff ? (
            <>
              <p>{staff.sentence}</p>
              <div className="kpi staff-quoted">
                <p className="kpi-value">{staff.quoted.value}</p>
                <p className="kpi-label">{staff.quoted.detail}</p>
              </div>
              {staff.rows.length > 0 ? (
                <div className="staff-table-wrap" role="region" aria-labelledby="staff-table-caption" tabIndex={0}>
                  <table className="staff-table">
                    <caption id="staff-table-caption">Per staff member at this event</caption>
                    <thead>
                      <tr>
                        <th scope="col">Member</th>
                        <th scope="col">Captures</th>
                        <th scope="col">Consent rate</th>
                        <th scope="col">Under 18</th>
                        <th scope="col">Drafts approved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {staff.rows.map((r) => (
                        <tr key={r.key}>
                          <th scope="row">{r.name}</th>
                          <td>{r.captures}</td>
                          <td>{r.consent}</td>
                          <td>{r.minors}</td>
                          <td>{r.drafts}</td>
                        </tr>
                      ))}
                    </tbody>
                    {staff.totals ? (
                      <tfoot>
                        <tr>
                          <th scope="row">{staff.totals.name}</th>
                          <td>{staff.totals.captures}</td>
                          <td>{staff.totals.consent}</td>
                          <td>{staff.totals.minors}</td>
                          <td>{staff.totals.drafts}</td>
                        </tr>
                      </tfoot>
                    ) : null}
                  </table>
                </div>
              ) : null}
              <ul className="small muted staff-definitions">
                {staff.definitions.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </>
          ) : staffFailed ? (
            <p role="alert" className="app-error">
              The staff numbers could not be loaded right now. Nothing was changed.
            </p>
          ) : null}
        </section>
      ) : null}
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
    </AppPage>
  );
}
