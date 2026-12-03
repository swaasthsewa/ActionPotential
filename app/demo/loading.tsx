// Loading state for /demo (task 16.2, CR1-R13.2; CR-02 W2-K6, CR2-R32.5): the AppPage head of the page ("Demo: Try
// ActionPotential") and skeleton blocks shaped like the persona cards and the paste box, with the words and shape from
// loadingView("demo") in src/views/error-pages.ts.
import { AppPage } from "../../components/shell/app-page.tsx";
import { loadingView } from "../../src/views/error-pages.ts";

export default function Loading() {
  const view = loadingView("demo");
  return (
    <AppPage kicker="Demo" title={view.title ?? "Try ActionPotential"} lede={<span role="status">{view.label}</span>} className="demo-page">
      <div aria-hidden="true" aria-busy="true">
        {view.blocks.map((b, i) => (
          <div key={i} className={b === "card" ? "app-card app-skeleton" : "shell-skeleton"} />
        ))}
      </div>
    </AppPage>
  );
}
