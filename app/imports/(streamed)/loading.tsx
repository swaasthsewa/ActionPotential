// Loading state for /imports: skeleton rows shaped like the cards (ui.md rule 8). UNVERIFIED under Next.js.
// In the (streamed) route group so it covers /imports and /imports/new only: /imports/[id] renders whole on the server, so with JavaScript off it
// shows the import and its <noscript> meta refresh works instead of a skeleton that never swaps (W1-G3, CR2-R14.3).
export default function Loading() {
  return (
    <main className="app-page" aria-busy="true">
      <h1>Imports</h1>
      <p className="app-lede" role="status">
        Loading your imports
      </p>
      <ul className="app-list">
        <li className="app-card app-skeleton" />
        <li className="app-card app-skeleton" />
      </ul>
    </main>
  );
}
