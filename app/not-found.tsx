// Unknown paths and missing records (task 16.2, CR1-R13.2). The text is in src/views/error-pages.ts.
import { notFoundView } from "../src/views/error-pages.ts";

export default function NotFound() {
  const v = notFoundView();
  return (
    <main className="app-page">
      <h1>{v.title}</h1>
      <p className="app-lede">{v.message}</p>
      <ul className="app-list">
        {v.links.map((l) => (
          <li key={l.href}>
            <a className="app-button" href={l.href}>
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
