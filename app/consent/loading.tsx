// Loading state for /consent (task 24; CR-02 W2-I3, CR2-R32.4): the AppPage head of the ledger ("Consent ledger: <sentence>")
// and skeletons shaped like the stored check, the Trust panel and the event list. UNVERIFIED under Next.js.
import { AppPage } from "../../components/shell/app-page.tsx";
import { Skeleton } from "../../components/shell.tsx";

export default function Loading() {
  return (
    <AppPage kicker="Consent ledger" title="Checking the consent ledger" className="consent-page">
      <Skeleton label="Loading the check, the Trust panel and the events" rows={4} />
    </AppPage>
  );
}
