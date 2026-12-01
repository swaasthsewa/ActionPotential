// Loading state for /docs and /docs/[slug] (ui.md rule 8).
export default function Loading() {
  return (
    <main className="app-page" aria-busy="true">
      <h1>Docs</h1>
      <p className="app-lede" role="status">
        Loading the page
      </p>
      <ul className="app-list">
        <li className="app-card app-skeleton" />
        <li className="app-card app-skeleton" />
      </ul>
    </main>
  );
}
