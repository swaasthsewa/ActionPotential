// The loading state of the events, Expo Mode, card review and card batch pages on the V1 shell (CR-02 W2-E9; CR2-R32.1;
// ui.md rule 8; CR2-R8.3). The same AppPage head as the page that is on its way (kicker and a loading sentence), then blocks
// shaped like its content. The blocks are marked busy until the page replaces them (the e2e helpers wait for aria-busy to
// clear) and hidden from assistive tech; the status names what is loading. A server component.
import { AppPage } from "../shell/app-page.tsx";

export function ZonePageLoading({ kicker, label, blocks, className }: { kicker: string; label: string; blocks: readonly ("bar" | "card")[]; className?: string }) {
  return (
    <AppPage kicker={kicker} title={label} className={className}>
      <div aria-busy="true" role="status" aria-label={label}>
        {blocks.map((b, i) => (
          <div key={i} aria-hidden="true" className={b === "card" ? "app-card app-skeleton" : "shell-skeleton"} />
        ))}
      </div>
    </AppPage>
  );
}
