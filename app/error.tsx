"use client";
// The error boundary for every page (task 16.2, CR1-R13.2, AC-R34.11). Plain words and a retry; the error's message, stack and
// digest are never shown (the server logs them). The text is in src/views/error-pages.ts.
import { errorPageView } from "../src/views/error-pages.ts";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const v = errorPageView();
  return (
    <main className="app-page">
      <h1>{v.title}</h1>
      <section className="app-card" role="alert" aria-live="assertive">
        <p>{v.message}</p>
        <p>
          <button type="button" className="app-button" onClick={() => reset()}>
            {v.retryLabel}
          </button>{" "}
          <a href={v.link.href}>{v.link.label}</a>
        </p>
      </section>
    </main>
  );
}
