// /imports/[id] (task 18.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/imports.ts.
import { logFailure } from "../../../src/web-log.ts";
import { notFound } from "next/navigation";
import { importsReader, sessionOrRedirect } from "../../../src/web-data.ts";
import { importDetailView } from "../../../src/views/imports.ts";

export const dynamic = "force-dynamic";

export default async function ImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await sessionOrRedirect();
  let load: Parameters<typeof importDetailView>[0];
  try {
    load = { ok: true, record: await (await importsReader()).get(session.workspaceId, id) };
  } catch (e) {
    logFailure("/imports/[id]", e);
    load = { ok: false };
  }
  const view = importDetailView(load, id);
  if (view.state === "missing") notFound();
  if (view.state === "error") {
    return (
      <main className="app-page">
        <h1>Import</h1>
        <p className="app-error" role="alert">
          {view.sentence}. Nothing was changed.
        </p>
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      </main>
    );
  }
  const r = view.row;
  return (
    <main className="app-page">
      <h1>{r.sourceLabel}</h1>
      <p className="app-lede">{view.sentence}</p>
      <p className="app-status">{r.statusWord}</p>
      <p>{r.reason}</p>
      <p role="status" aria-live="polite">
        {r.progressText}
      </p>
      {r.percent !== null ? <progress max={100} value={r.percent} aria-label="Progress" /> : null}
      {r.errors.length > 0 ? (
        <section aria-labelledby="errors-h">
          <h2 id="errors-h">What went wrong</h2>
          <ul>
            {r.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <p>
        <a href="/imports">Back to imports</a>
      </p>
    </main>
  );
}
