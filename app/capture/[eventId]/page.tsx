// /capture/[eventId] (task 21.2; D6 layout since CR-01 task 40.1): Expo_Mode for one Event. Members (owner and staff). The page
// is a thin server shell; the capture, Offline_Queue and sync live in components/expo-capture.tsx. Camera access is allowed
// only on /capture (headers.ts). The page tells the island whether this is a demo copy (the network pill may then simulate
// offline) and the workspace's median capture time, for the capture button's words (CR1-R43.1, CR1-R43.2), and whether this
// site can turn voice notes into text (CR-01 task 50.3). Styles: styles/pages/expo.css.
import "../../../styles/pages/expo.css";
import { notFound } from "next/navigation";
import { eventStore, isDemoCopy, sessionOrRedirect, voiceNotesOffered, workspaceCaptureMedian } from "../../../src/web-data.ts";
import { logFailure } from "../../../src/web-log.ts";
import { ExpoCapture } from "../../../components/expo-capture.tsx";
import { asksAge } from "../../../src/views/events.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CapturePage({ params }: { params: Promise<{ eventId: string }> }) {
  const session = await sessionOrRedirect();
  const { eventId } = await params;
  if (!UUID.test(eventId)) notFound();
  const row = await (await eventStore()).get(session.workspaceId, eventId);
  if (!row) notFound();
  // Neither read may stop a booth from capturing: a failure reads as "not a demo copy" and "not measured yet".
  const [demo, median] = await Promise.all([
    isDemoCopy(session.workspaceId).catch((e: unknown) => {
      logFailure("/capture demo check", e);
      return false;
    }),
    workspaceCaptureMedian(session.workspaceId).catch((e: unknown) => {
      logFailure("/capture timing", e);
      return null;
    }),
  ]);
  return (
    <main className="app-page expo-page">
      <ExpoCapture eventId={eventId} eventName={row.name} demo={demo} workspaceMedianSeconds={median} askAge={asksAge(row.kind)} voiceNotes={voiceNotesOffered()} />
      <p className="small">
        <a href={`/events/${eventId}`}>Captures, recap and booth QR for this event</a>
      </p>
    </main>
  );
}
