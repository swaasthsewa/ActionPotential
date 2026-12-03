// /imports/new (task 18.3): send a WhatsApp chat or a mailbox file. The logic is in src/views/imports-new.ts; the upload goes to
// POST /api/imports, which checks and reads the file and does not keep it.
import { sessionOrRedirect, settingsStore } from "../../../../src/web-data.ts";
import { importErrorText, importsNewView } from "../../../../src/views/imports-new.ts";
import { limitLabel } from "../../../../src/views/imports-new.ts";
import { SIZE_LIMITS } from "../../../../src/modules/upload/index.ts";
import { LimitRefusalNotice } from "../../../../components/limit-notices.tsx";

export const dynamic = "force-dynamic";

export default async function NewImportPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const session = await sessionOrRedirect();
  const q = (await searchParams) ?? {};
  const view = importsNewView(await (await settingsStore()).get(session.workspaceId));
  const error = importErrorText(q.error);
  return (
    <main className="app-page">
      <h1>Add an import</h1>
      <p className="app-lede">{view.sentence}</p>
      {error ? (
        <p role="alert" className="app-error">
          {error}
        </p>
      ) : null}
      <LimitRefusalNotice session={session} error={q.error} />
      {view.blocked ? (
        <p role="alert" className="app-error">
          {view.blocked.reason} <a href={view.blocked.href}>Open workspace settings</a>
        </p>
      ) : (
        <form method="post" action="/api/imports" encType="multipart/form-data" className="auth-form">
          <fieldset>
            <legend>What are you sending?</legend>
            <label className="public-tick">
              <input type="radio" name="kind" value="whatsapp" required defaultChecked />
              WhatsApp chat (.txt or .zip, up to {limitLabel(SIZE_LIMITS.whatsapp)})
            </label>
            <label className="public-tick">
              <input type="radio" name="kind" value="mbox" required />
              Mailbox file (.mbox or .eml, up to {limitLabel(SIZE_LIMITS.mbox)})
            </label>
          </fieldset>
          <label>
            File
            <span className="auth-hint">{view.availability}</span>
            <input type="file" name="file" required accept=".txt,.zip,.mbox,.eml,text/plain,application/zip,application/mbox,message/rfc822" />
          </label>
          <p className="app-muted">{view.notice}</p>
          <button type="submit">Send the file</button>
        </form>
      )}
      <ul className="app-list">
        {view.kinds.map((k) => (
          <li key={k.kind} className="app-card">
            <h2>{k.label}</h2>
            <p>{k.how}</p>
            <p className="app-muted">{k.limit}</p>
          </li>
        ))}
      </ul>
      <section aria-labelledby="export-help">
        <h2 id="export-help">How to export a WhatsApp chat</h2>
        <p>{view.exportHelp.android}</p>
        <p>{view.exportHelp.iphone}</p>
      </section>
      <a className="app-button" href={view.back.href}>
        {view.back.label}
      </a>
    </main>
  );
}
