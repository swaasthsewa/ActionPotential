// The owner-only refusal (task 16.2, CR1-R13.1, AC-R35.2), shown on the owner page itself so a staff member sees why it did not
// open and where to go. Text and link come from src/views/error-pages.ts.
import type { OwnerOnlyView } from "../src/views/error-pages.ts";

export function OwnerOnly({ title, view }: { title: string; view: OwnerOnlyView }) {
  return (
    <main className="app-page">
      <h1>{title}</h1>
      <p role="alert" className="app-error">
        {view.message}
      </p>
      <a className="app-button" href={view.link.href}>
        {view.link.label}
      </a>
    </main>
  );
}
