// /imports (task 18.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/imports.ts.
import { logFailure } from "../../../src/web-log.ts";
import { importsReader, sessionOrRedirect } from "../../../src/web-data.ts";
import { importsPageView, type ImportsLoad } from "../../../src/views/imports.ts";
import { StatusBadge } from "../../../components/shell.tsx";

export const dynamic = "force-dynamic";

export default async function ImportsPage() {
  const session = await sessionOrRedirect();
  let load: ImportsLoad;
  try {
    load = { ok: true, records: await (await importsReader()).list(session.workspaceId) };
  } catch (e) {
    logFailure("/imports", e);
    load = { ok: false };
  }
  const view = importsPageView(load);
  return (
    <main className="app-page">
      <h1>Imports</h1>
      <p className="app-lede">{view.sentence}</p>
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
      {view.action ? (
        <a className="app-button" href={view.action.href}>
          {view.action.label}
        </a>
      ) : (
        <a className="app-button" href="/imports/new">
          Add an import
        </a>
      )}
      {view.rows.length > 0 ? (
        <ul className="app-list">
          {view.rows.map((r) => (
            <li key={r.id} className={`app-card app-tone-${r.tone}`}>
              <h2>
                <a href={r.href}>{r.sourceLabel}</a>
              </h2>
              <p className="app-status">
                <StatusBadge kind={r.badge} />
              </p>
              <p>{r.reason}</p>
              {r.progressText ? (
                <p role="status" aria-live="polite">
                  {r.progressText}
                </p>
              ) : null}
              {r.percent !== null ? <progress max={100} value={r.percent} aria-label={`${r.sourceLabel} progress`} /> : null}
              <p className="app-muted">{r.createdOn}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}
