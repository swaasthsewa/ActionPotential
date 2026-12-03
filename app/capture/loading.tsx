// Loading state for /capture/[eventId], Expo Mode (ui.md rule 8; CR2-R8.3, W1-A3; CR-02 W2-E9, CR2-R32.1). The root loading
// state is gone, so public pages render without JavaScript; this keeps the skeleton Expo Mode had under it, now with the
// page's compact AppPage head (kicker "Expo Mode"; the event's name is what loads, so it is not guessed), then the network
// row and the capture cards.
import { ZonePageLoading } from "../../components/expo/page-loading.tsx";

export default function Loading() {
  return <ZonePageLoading kicker="Expo Mode" label="Loading Expo Mode" blocks={["bar", "card", "card"]} className="expo-page" />;
}
