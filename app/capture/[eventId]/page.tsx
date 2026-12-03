// /capture/[eventId] (task 21.2; D6 layout since CR-01 task 40.1): Expo_Mode for one Event. Members (owner and staff). The page
// is a thin server shell; the capture, Offline_Queue and sync live in components/expo-capture.tsx. Camera access is allowed
// only on /capture (headers.ts). The page tells the island whether this is a demo copy (the network pill may then simulate
// offline) and the workspace's median capture time, for the capture button's words (CR1-R43.1, CR1-R43.2), and whether this
// site can turn voice notes into text (CR-01 task 50.3). Styles: styles/pages/expo.css.
// CR-02 W1-E1 (CR2-R12.1): the page also hands the island the event's booth QR (the visitor QR), drawn on the server, so the
// "Ask now" button after a not-asked capture shows it at once, from the cached page offline too.
// CR-02 W2-E9 (CR2-R32.1): the page is on the V1 shell. AppPage's h1 reads "Expo Mode: {event}" and is drawn as the old compact
// one-line head (styles/pages/expo.css, .expo-page), not the display-size sentence of other pages, so the capture screen keeps
// its phone-first layout: the chips, tags and shutter stay within one hand's reach at 320 and 360 px. The island no longer
// draws its own heading; its network pill row stays.
import "../../../styles/pages/expo.css";
import { notFound } from "next/navigation";
import { appBaseUrl, eventStore, isDemoCopy, masterKey, sessionOrRedirect, voiceNotesOffered, workspaceCaptureMedian } from "../../../src/web-data.ts";
import { logFailure } from "../../../src/web-log.ts";
import { ExpoCapture } from "../../../components/expo-capture.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";
import { asksAge, visitorQrFor } from "../../../src/views/events.ts";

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
  // A QR that cannot be drawn never stops a booth: the island then points to the event page's printed one.
  let visitorQr: ReturnType<typeof visitorQrFor> = null;
  try {
    visitorQr = visitorQrFor(appBaseUrl(), masterKey(), session.workspaceId, eventId);
  } catch (e) {
    logFailure("/capture visitor QR", e);
  }
  return (
    <AppPage kicker="Expo Mode" title={row.name} className="expo-page">
      <ExpoCapture eventId={eventId} eventName={row.name} demo={demo} workspaceMedianSeconds={median} askAge={asksAge(row.kind)} voiceNotes={voiceNotesOffered()} visitorQr={visitorQr} />
      <p className="small">
        <a href={`/events/${eventId}`}>Captures, recap and booth QR for this event</a>
      </p>
    </AppPage>
  );
}
