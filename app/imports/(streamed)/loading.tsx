// Loading state for /imports: skeleton rows shaped like the cards (ui.md rule 8). UNVERIFIED under Next.js.
// In the (streamed) route group so it covers /imports and /imports/new only: /imports/[id] renders whole on the server, so with JavaScript off it
// shows the import and its <noscript> meta refresh works instead of a skeleton that never swaps (W1-G3, CR2-R14.3).
// CR-02 W2-G6: the head has AppPage's shape (the kicker "Imports" and a sentence in the h1), so the page does not jump when it
// swaps in. Written out rather than <AppPage>, because the skeleton's <main> carries aria-busy.
import { appPageClass } from "../../../components/shell/app-page-model.ts";

export default function Loading() {
  return (
    <main className={appPageClass("imports-page")} aria-busy="true">
      <header className="ap-page-head">
        <h1 className="ap-page-title">
          <span className="kicker">
            Imports<span className="sr-suffix">:</span>
          </span>{" "}
          <span className="ap-page-sentence" role="status">
            Loading your imports
          </span>
        </h1>
      </header>
      <ul className="app-list">
        <li className="app-card app-skeleton" />
        <li className="app-card app-skeleton" />
      </ul>
    </main>
  );
}
