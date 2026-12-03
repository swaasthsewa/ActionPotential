// Loading state for /campaigns/[id] (ui.md rule 8; CR-02 W2-H2): the AppPage head with the kicker "Campaign", then cards shaped like the page.
import { CampaignPageLoading } from "../../../components/campaigns/page-loading.tsx";

export default function Loading() {
  return <CampaignPageLoading kicker="Campaign" label="Loading the campaign" cards={4} className="campaign-page" />;
}
