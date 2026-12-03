// /imports/new (task 18.3): send a WhatsApp chat or a mailbox file. The logic is in src/views/imports-new.ts; the upload goes to
// POST /api/imports, which checks and reads the file and does not keep it.
// CR-02: on the V1 shell (AppPage, W2-G6, CR2-R32.3), and "Paste a chat" (W2-G5, CR2-R26.1): pasted text goes to
// POST /api/imports/paste, which runs it through importSnippet. Both forms wait for a grievance contact.
// CR-02 W3-L3 (CR2-R37.1): the DirectUpload island sends the file straight to S3 where the site has it, then posts the key.
import { sessionOrRedirect, settingsStore } from "../../../../src/web-data.ts";
import { importErrorText, importsNewView } from "../../../../src/views/imports-new.ts";
import { limitLabel } from "../../../../src/views/imports-new.ts";
import { SIZE_LIMITS } from "../../../../src/modules/upload/index.ts";
import { LimitRefusalNotice } from "../../../../components/limit-notices.tsx";
import { AppPage } from "../../../../components/shell/app-page.tsx";
import { DirectUpload } from "./direct-upload.tsx";

export const dynamic = "force-dynamic";

export default async function NewImportPage({ searchParams }: { searchParams?: Promise<{ error?: string }> }) {
  const session = await sessionOrRedirect();
  const q = (await searchParams) ?? {};
  const view = importsNewView(await (await settingsStore()).get(session.workspaceId));
  const error = importErrorText(q.error);
  return (
    <AppPage
      kicker="Imports"
      title="Add an import"
      lede={view.sentence}
      className="imports-page"
      notice={
        <>
          {error ? (
            <p role="alert" className="app-error">
              {error}
            </p>
          ) : null}
          <LimitRefusalNotice session={session} error={q.error} />
        </>
      }
    >
      {view.blocked ? (
        <p role="alert" className="app-error">
          {view.blocked.reason} <a href={view.blocked.href}>Open workspace settings</a>
        </p>
      ) : (
        <>
          <form id="import-file-form" method="post" action="/api/imports" encType="multipart/form-data" className="auth-form">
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
            <p id="import-file-status" role="status" aria-live="polite" className="app-muted" />
            <button type="submit">Send the file</button>
          </form>
          <DirectUpload formId="import-file-form" statusId="import-file-status" />
          <section aria-labelledby="paste-h" className="app-card" id="paste">
            <h2 id="paste-h">{view.paste.heading}</h2>
            <p>{view.paste.sentence}</p>
            <form method="post" action="/api/imports/paste" className="auth-form">
              <label>
                {view.paste.label}
                <span className="auth-hint">{view.paste.hint}</span>
                <textarea name="text" rows={8} required maxLength={view.paste.maxLength} spellCheck={false} />
              </label>
              <p className="app-muted">{view.notice}</p>
              <button type="submit">{view.paste.button}</button>
            </form>
          </section>
        </>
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
    </AppPage>
  );
}
