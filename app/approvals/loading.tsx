// Loading state for /approvals (ui.md rule 8): the AppPage head of the desk (CR-02 W2-B6) and skeleton cards shaped like the
// drafts. UNVERIFIED under Next.js.
import { AppPage } from "../../components/shell/app-page.tsx";

export default function Loading() {
  return (
    <AppPage kicker="Approvals" title={<span role="status">Loading your drafts</span>} className="approvals-page">
      <ul className="app-list" aria-hidden="true" aria-busy="true">
        <li className="app-card app-skeleton" />
        <li className="app-card app-skeleton" />
      </ul>
    </AppPage>
  );
}
