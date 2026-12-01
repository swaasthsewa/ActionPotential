// /docs (task 10.4, AC-R32.9): the list of Docs_Pages. Public: no session is needed (OPEN_PAGES in edge-guard.ts).
import "../../components/docs.css";
import { docsIndexView } from "../../src/views/docs.ts";

export const dynamic = "force-dynamic";

export default function DocsIndexPage() {
  const view = docsIndexView();
  return (
    <main className="app-page doc-page">
      <h1>{view.heading}</h1>
      <p className="app-lede">{view.sentence}</p>
      <ul className="app-list">
        {view.items.map((item) => (
          <li key={item.href} className="app-card">
            <h2>
              <a className="doc-index-link" href={item.href}>
                {item.title}
              </a>
            </h2>
            <p>{item.summary}</p>
          </li>
        ))}
      </ul>
      <p>
        <a className="doc-nav-link" href="/">
          Go to the app
        </a>
      </p>
    </main>
  );
}
