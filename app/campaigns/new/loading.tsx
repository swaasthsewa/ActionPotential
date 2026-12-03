// Loading state for /campaigns/new (ui.md rule 8; CR-02 W2-H1): the AppPage head with the kicker "Campaigns", then cards shaped like the page.
import { CampaignPageLoading } from "../../../components/campaigns/page-loading.tsx";

export default function Loading() {
  return <CampaignPageLoading kicker="Campaigns" label="Counting the audience" cards={2} className="campaign-page" />;
}
