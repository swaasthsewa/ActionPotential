// /exports/event/[id] (CR-02 W2-H4; CR2-R28.2): an event packet on print-styled sheets: the booth recap (capture time, cards,
// self-consent share), the staff table and the quoted pipeline (ZE's recap, src/views/event-recap.ts), and the deals of the
// people met at the event. The browser prints it, or saves it as a PDF; no PDF library. Owner only. UNVERIFIED under Next.js;
// the logic is in src/views/export-print.ts.
import "../../../../styles/pages/campaigns.css";
import { notFound } from "next/navigation";
import { logFailure } from "../../../../src/web-log.ts";
import { eventRecapFor, eventStore, sessionOrRedirect, workspaceClient } from "../../../../src/web-data.ts";
import { withWorkspace } from "../../../../src/platform/tenancy/index.ts";
import { recapMetrics, staffRecapView } from "../../../../src/views/event-recap.ts";
import { loadStaffRecap } from "../../../../src/views/event-recap-store.ts";
import { readPipelineRows } from "../../../../src/views/export-store.ts";
import { eventPacketView, PRINT_HINT, type EventPacketView } from "../../../../src/views/export-print.ts";
import { campaignOwnerOnly } from "../../../../src/views/campaigns.ts";
import { OwnerOnly } from "../../../../components/owner-only.tsx";
import { AppPage } from "../../../../components/shell/app-page.tsx";
import { PrintButton } from "../../../../components/campaigns/print-button.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Event packet · ActionPotential" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EventPacketPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await sessionOrRedirect();
  const refused = campaignOwnerOnly(session.role);
  if (refused) return <OwnerOnly title="Print an event packet" view={refused} />;
  const { id: raw } = await params;
  if (!UUID.test(raw)) notFound();
  const id = raw.toLowerCase();
  const ws = session.workspaceId;
  const event = await (await eventStore()).get(ws, id);
  if (!event) notFound();
  let view: EventPacketView | null = null;
  try {
    const client = await workspaceClient();
    const [recap, staff, pipeline] = [await eventRecapFor(ws, id), await loadStaffRecap(client, ws, id), await withWorkspace(client, ws, (tx) => readPipelineRows(tx, ws, { eventId: id }))];
    view = eventPacketView(event, recapMetrics(recap), staffRecapView(staff), pipeline);
  } catch (e) {
    logFailure("/exports/event/[id]", e);
  }
  if (!view) {
    return (
      <AppPage kicker="Print an event packet" title={event.name} className="export-page">
        <section className="app-card" role="alert">
          <h2>Something went wrong</h2>
          <p>The event packet could not be loaded right now. Nothing was changed.</p>
          <a className="btn line" href={`/exports/event/${id}`}>
            Try again
          </a>
        </section>
      </AppPage>
    );
  }
  return (
    <AppPage
      kicker="Print an event packet"
      title={event.name}
      lede={PRINT_HINT}
      className="export-page"
      actions={
        <>
          <PrintButton />
          <a className="btn line export-no-print" href={`/events/${id}`}>
            Back to the event
          </a>
        </>
      }
    >
      <article className="card pad export-sheet" aria-labelledby="packet-h">
        <header>
          <h2 id="packet-h">{view.title}</h2>
          <p>{view.when}</p>
        </header>
        <section aria-labelledby="packet-recap-h">
          <h3 id="packet-recap-h">At the booth</h3>
          <dl className="export-facts">
            {view.metrics.map((m) => (
              <div key={m.id} className="contents">
                <dt>{m.label}</dt>
                <dd>
                  {m.value}
                  {m.detail ? <span className="small muted"> ({m.detail})</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section aria-labelledby="packet-staff-h">
          <h3 id="packet-staff-h">Staff and quoted pipeline</h3>
          <p>{view.staff.sentence}</p>
          <p>
            <strong>{view.staff.quoted.value}</strong> <span className="small">{view.staff.quoted.detail}</span>
          </p>
          {view.staff.rows.length > 0 ? (
            <div className="campaign-table-wrap" role="region" aria-labelledby="packet-staff-caption" tabIndex={0}>
              <table className="campaign-table">
                <caption id="packet-staff-caption">Per staff member at this event</caption>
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
                  {view.staff.rows.map((r) => (
                    <tr key={r.key}>
                      <th scope="row">{r.name}</th>
                      <td>{r.captures}</td>
                      <td>{r.consent}</td>
                      <td>{r.minors}</td>
                      <td>{r.drafts}</td>
                    </tr>
                  ))}
                  {view.staff.totals ? (
                    <tr>
                      <th scope="row">{view.staff.totals.name}</th>
                      <td>{view.staff.totals.captures}</td>
                      <td>{view.staff.totals.consent}</td>
                      <td>{view.staff.totals.minors}</td>
                      <td>{view.staff.totals.drafts}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}
          <ul className="small muted campaign-legend">
            {view.staff.definitions.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="packet-pipeline-h">
          <h3 id="packet-pipeline-h">Pipeline from this event</h3>
          <p>{view.pipeline.sentence}</p>
          {view.pipeline.rows.length > 0 ? (
            <div className="campaign-table-wrap" role="region" aria-labelledby="packet-pipeline-h" tabIndex={0}>
              <table className="campaign-table">
                <thead>
                  <tr>
                    <th scope="col">Person</th>
                    <th scope="col">Organisation</th>
                    <th scope="col">Stage</th>
                    <th scope="col">Value</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {view.pipeline.rows.map((r) => (
                    <tr key={r.key}>
                      <th scope="row">{r.person}</th>
                      <td>{r.organisation}</td>
                      <td>{r.stage}</td>
                      <td>{r.value}</td>
                      <td>{r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      </article>
    </AppPage>
  );
}
