// Loading state for /events (ui.md rule 8; CR-02 W2-E9, CR2-R32.1): the AppPage head with the kicker "Events" and two list
// cards. It sits in the (list) route group, next to the list page only, so the card batch pages under /events/[id]/cards
// have no loading state above them and render without JavaScript (CR2-R8.3, W2-E6's no-script form).
import { ZonePageLoading } from "../../../components/expo/page-loading.tsx";

export default function Loading() {
  return <ZonePageLoading kicker="Events" label="Loading your events" blocks={["card", "card"]} />;
}
