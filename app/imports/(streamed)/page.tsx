// /imports (task 18.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/imports.ts.
// CR-02 W2-G6 (CR2-R32.3): on the V1 shell (AppPage): the kicker "Imports" and the page's sentence in the h1, the add link in
// the actions row.
import { logFailure } from "../../../src/web-log.ts";
import { importsReader, sessionOrRedirect } from "../../../src/web-data.ts";
import { importsPageView, type ImportsLoad } from "../../../src/views/imports.ts";
import { StatusBadge } from "../../../components/shell.tsx";
import { AppPage } from "../../../components/shell/app-page.tsx";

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
  const add = view.action ?? { label: "Add an import", href: "/imports/new" };
  return (
    <AppPage
      kicker="Imports"
      title={view.sentence}
      className="imports-page"
      actions={
        <a className="app-button" href={add.href}>
          {add.label}
        </a>
      }
    >
      {view.state === "error" ? (
        <p className="app-error" role="alert">
          Something went wrong on our side, and nothing was changed.
        </p>
      ) : null}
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
    </AppPage>
  );
}
