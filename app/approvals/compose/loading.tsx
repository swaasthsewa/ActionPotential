// Loading state for /approvals/compose (ui.md rule 8): the AppPage head and a skeleton shaped like the composer card.
// UNVERIFIED under Next.js.
import { AppPage } from "../../../components/shell/app-page.tsx";

export default function Loading() {
  return (
    <AppPage kicker="Approvals" title="New draft" lede={<span role="status">Loading the composer</span>} className="approvals-page">
      <div className="card pad app-skeleton composer-skeleton" aria-hidden="true" aria-busy="true" />
    </AppPage>
  );
}
