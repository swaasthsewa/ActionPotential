// Loading state for /events/new (ui.md rule 8; CR-02 W2-E9, CR2-R32.1): the AppPage head with the kicker "Events", then the
// form. The events list's own loading state is in the (list) route group, so it no longer covers this page.
import { ZonePageLoading } from "../../../components/expo/page-loading.tsx";

export default function Loading() {
  return <ZonePageLoading kicker="Events" label="Loading the event form" blocks={["bar", "bar", "bar", "card"]} />;
}
