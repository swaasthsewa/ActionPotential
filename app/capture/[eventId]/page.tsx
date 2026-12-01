// /capture/[eventId] (task 21.2): Expo_Mode for one Event. Members (owner and staff). The page is a thin server shell; the
// capture, Offline_Queue and sync live in components/expo-capture.tsx. Camera access is allowed only on /capture (headers.ts).
import { notFound } from "next/navigation";
import { eventStore, sessionOrRedirect } from "../../../src/web-data.ts";
import { ExpoCapture } from "../../../components/expo-capture.tsx";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CapturePage({ params }: { params: Promise<{ eventId: string }> }) {
  const session = await sessionOrRedirect();
  const { eventId } = await params;
  if (!UUID.test(eventId)) notFound();
  const row = await (await eventStore()).get(session.workspaceId, eventId);
  if (!row) notFound();
  return (
    <main className="app-page expo-page">
      <h1>Expo Mode</h1>
      <p className="app-lede">
        {row.name}. Photograph each card, then tap a tag. Works without a network.
      </p>
      <ExpoCapture eventId={eventId} eventName={row.name} />
      <p>
        <a href={`/events/${eventId}`}>Captures and summary for this event</a>
      </p>
    </main>
  );
}
