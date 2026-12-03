// Loading state for /captures/[id] (ui.md rule 8; CR-02 W2-E9, CR2-R32.1): the card review's AppPage head (kicker "Card
// review") and the card block.
import { ZonePageLoading } from "../../../components/expo/page-loading.tsx";

export default function Loading() {
  return <ZonePageLoading kicker="Card review" label="Loading the card" blocks={["card"]} className="capture-review-page" />;
}
