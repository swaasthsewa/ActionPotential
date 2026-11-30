// /events/[id] (task 15.1, AC-R2.2a, AC-R2.2b): the event, its booth address and a printable A5 poster. UNVERIFIED under Next.js.
// The Booth_QR image is not drawn yet (no QR library installed); the poster prints the booth address in large type.
import { notFound } from "next/navigation";
import { sessionOrRedirect, eventStore, settingsStore, masterKey, appBaseUrl } from "../../../src/web-data.ts";
import { eventDetailView } from "../../../src/views/events.ts";
import { LegalBanner, PageSummary } from "../../../components/shell.tsx";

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
  return (
    <main className="app-page">
      <h1>{view.event.name}</h1>
      <PageSummary sentence={`${view.event.kindLabel}. ${view.event.when}.`} fallback="Event." />
      <p className="app-muted">Print this page to get an A5 poster for your booth.</p>
      <article className="poster" aria-label="Booth poster">
        <h2 className="poster-title">{p.heading}</h2>
        {p.venue ? <p>{p.venue}</p> : null}
        <p>{p.callToAction}</p>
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
