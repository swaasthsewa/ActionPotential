// Loading state for /events/[id] (ui.md rule 8; CR-02 W2-E9, CR2-R32.1): the AppPage head with the kicker "Event", then the
// summary, the recap card and the capture list. It sits in the (detail) route group so the card batch pages under
// /events/[id]/cards have no loading state above them and render without JavaScript (CR2-R8.3, W2-E6's no-script form).
import { ZonePageLoading } from "../../../../components/expo/page-loading.tsx";

export default function Loading() {
  return <ZonePageLoading kicker="Event" label="Loading the event" blocks={["bar", "card", "card"]} />;
}
