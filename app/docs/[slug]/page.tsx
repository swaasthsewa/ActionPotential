// /docs/[slug] (task 10.4, AC-R32.9): one Docs_Page, rendered from docs/<file>.md by the safe Markdown reader. Public.
// The slug only selects an entry of DOC_PAGES; it is never used as a path.
import { notFound } from "next/navigation";
import "../../../components/docs.css";
import { docPageView } from "../../../src/views/docs.ts";
import { readDocFile } from "../../../src/views/docs-store.ts";
import { MarkdownBlocks } from "../../../components/markdown-view.ts";
import { logFailure } from "../../../src/web-log.ts";

export const dynamic = "force-dynamic";

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const view = docPageView(slug, (file) => {
    try {
      return readDocFile(file);
    } catch (e) {
      logFailure("/docs/[slug]", e);
      throw e;
    }
  });
  if (view.state === "not_found") notFound();
  return (
    <main className="app-page doc-page">
      <p>
        <a className="doc-nav-link" href="/docs">
          All docs
        </a>
      </p>
      <h1>{view.heading}</h1>
      <p className="app-lede">{view.sentence}</p>
      {view.state === "error" ? (
        <p role="alert" className="app-error">
          {view.message}
        </p>
      ) : (
        <MarkdownBlocks blocks={view.blocks} />
      )}
    </main>
  );
}
