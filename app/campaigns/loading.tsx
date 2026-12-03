// Loading state for /campaigns (ui.md rule 8; CR-02 W2-H1): the AppPage head with the kicker "Campaigns", then cards shaped like the page.
import { CampaignPageLoading } from "../../components/campaigns/page-loading.tsx";

export default function Loading() {
  return <CampaignPageLoading kicker="Campaigns" label="Loading your campaigns" cards={2} className="campaigns-page" />;
}
