// Loading state for /captures/[id] (ui.md rule 8). UNVERIFIED under Next.js.
export default function Loading() {
  return (
    <main className="app-page" aria-busy="true">
      <h1>Review this card</h1>
      <p className="app-lede" role="status">
        Loading the card
      </p>
      <div className="app-card app-skeleton" />
    </main>
  );
}
