// The loading state of the campaign and export print pages (CR-02 W2-H1 to W2-H4; ui.md rule 8): the AppPage head of the page
// on its way (its kicker and a loading sentence), then cards shaped like its sections. The blocks are marked busy until the
// page replaces them (the e2e helpers wait for aria-busy to clear) and hidden from assistive tech. A server component.
import { AppPage } from "../shell/app-page.tsx";

export function CampaignPageLoading({ kicker, label, cards = 2, className }: { kicker: string; label: string; cards?: number; className?: string }) {
  return (
    <AppPage kicker={kicker} title={label} className={className}>
      <div aria-busy="true" role="status" aria-label={label}>
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} aria-hidden="true" className="app-card app-skeleton" />
        ))}
      </div>
    </AppPage>
  );
}
