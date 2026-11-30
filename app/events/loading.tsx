// Loading state for /events (ui.md rule 8). UNVERIFIED under Next.js.
export default function Loading() {
  return (
    <main className="app-page" aria-busy="true">
      <h1>Events</h1>
      <p className="app-lede" role="status">
        Loading your events
      </p>
      <ul className="app-list">
        <li className="app-card app-skeleton" />
        <li className="app-card app-skeleton" />
      </ul>
    </main>
  );
}
