// The owner-only refusal (task 16.2, CR1-R13.1, AC-R35.2), shown on the owner page itself so a staff member sees why it did not
// open and where to go. Text and link come from src/views/error-pages.ts. On the V1 shell since CR-02 Wave 2 (CR2-R32.6): the
// kicker says "Owner only" and the title names the page, so the heading reads "Owner only: Admin".
import type { OwnerOnlyView } from "../src/views/error-pages.ts";
import { AppPage } from "./shell/app-page.tsx";

export function OwnerOnly({ title, view, kicker = "Owner only" }: { title: string; view: OwnerOnlyView; kicker?: string }) {
  return (
    <AppPage kicker={kicker} title={title}>
      <p role="alert" className="app-error">
        {view.message}
      </p>
      <a className="app-button" href={view.link.href}>
        {view.link.label}
      </a>
    </AppPage>
  );
}
