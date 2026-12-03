// Loading state for /exports/receipt/[id] (ui.md rule 8; CR-02 W2-H4): the AppPage head with the kicker "Print a receipt", then cards shaped like the page.
import { CampaignPageLoading } from "../../../../components/campaigns/page-loading.tsx";

export default function Loading() {
  return <CampaignPageLoading kicker="Print a receipt" label="Loading the receipt" cards={1} className="export-page" />;
}
