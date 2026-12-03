// Loading state for /exports/event/[id] (ui.md rule 8; CR-02 W2-H4): the AppPage head with the kicker "Print an event packet", then cards shaped like the page.
import { CampaignPageLoading } from "../../../../components/campaigns/page-loading.tsx";

export default function Loading() {
  return <CampaignPageLoading kicker="Print an event packet" label="Loading the event packet" cards={1} className="export-page" />;
}
