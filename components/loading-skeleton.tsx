// A loading state shaped like the page that is on its way (task 16.2, CR1-R13.2). The shape and words come from loadingView in
// src/views/error-pages.ts. The page is marked busy until the content replaces it; the blocks are hidden from assistive tech.
import type { LoadingView } from "../src/views/error-pages.ts";

export function LoadingSkeleton({ view }: { view: LoadingView }) {
  return (
    <main className={view.publicPage ? "app-page public-page" : "app-page"} aria-busy="true">
      {view.title ? <h1>{view.title}</h1> : null}
      <p className="app-lede" role="status">
        {view.label}
      </p>
      <div aria-hidden="true">
        {view.blocks.map((b, i) => (
          <div key={i} className={b === "card" ? "app-card app-skeleton" : "shell-skeleton"} />
        ))}
      </div>
    </main>
  );
}
