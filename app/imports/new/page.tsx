// /imports/new (task 18.3). UNVERIFIED: Next.js is not installed here. The logic is in src/views/imports-new.ts.
import { sessionOrRedirect, settingsStore } from "../../../src/web-data.ts";
import { importsNewView } from "../../../src/views/imports-new.ts";

export const dynamic = "force-dynamic";

export default async function NewImportPage() {
  const session = await sessionOrRedirect();
  const view = importsNewView(await (await settingsStore()).get(session.workspaceId));
  return (
    <main className="app-page">
      <h1>Add an import</h1>
      <p className="app-lede">{view.sentence}</p>
      <ul className="app-list">
        {view.kinds.map((k) => (
          <li key={k.kind} className="app-card">
            <h2>{k.label}</h2>
            <p>{k.how}</p>
            <p>{k.limit}</p>
          </li>
        ))}
      </ul>
      {view.blocked ? (
        <p role="alert" className="app-error">
          {view.blocked.reason} <a href={view.blocked.href}>Open Settings</a>
        </p>
      ) : null}
      <section>
        <h2>How to export a WhatsApp chat</h2>
        <p>{view.exportHelp.android}</p>
        <p>{view.exportHelp.iphone}</p>
      </section>
      <p>{view.notice}</p>
      <p role="status">{view.availability}</p>
      <a className="app-button" href={view.back.href}>
        {view.back.label}
      </a>
    </main>
  );
}
