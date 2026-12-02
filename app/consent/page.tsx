// /consent (task 24): the owner's Consent_Ledger, the stored-ledger check, the uploaded-export check, the Ledger_Export download
// and the Workspace public signing key. Not legal advice (AC-R39.5). Logic in src/views/consent.ts.
import { logFailure } from "../../src/web-log.ts";
import { consentDeps, sessionOrRedirect } from "../../src/web-data.ts";
import { consentPageView, uploadResultView, WHAT_A_CHECK_FINDS, WHAT_IT_DOES, type CheckView, type ConsentPageView } from "../../src/views/consent.ts";
import { ownerOnlyView } from "../../src/views/error-pages.ts";
import { OwnerOnly } from "../../components/owner-only.tsx";

export const dynamic = "force-dynamic";

function Check({ check, id, label }: { check: CheckView; id?: string; label: string }) {
  return (
    <section id={id} aria-label={label} className={`app-card consent-check ${check.ok ? "consent-ok" : "consent-break"}`} role={check.ok ? "status" : "alert"}>
      <h2>
        <span aria-hidden="true" className="shell-icon" /> {check.ok ? "Passed: " : "Failed: "}{check.title}
      </h2>
      <p>{check.message}</p>
    </section>
  );
}

export default async function ConsentPage({ searchParams }: { searchParams?: Promise<{ check?: string; scope?: string; seq?: string; reason?: string }> }) {
  const session = await sessionOrRedirect();
  // CR1-R13.1: a staff member sees the refusal here, before any ledger read.
  const refused = ownerOnlyView(session.role, "/consent");
  if (refused) return <OwnerOnly title="Consent ledger" view={refused} />;
  const q = (await searchParams) ?? {};
  let view: ConsentPageView;
  try {
    view = await consentPageView(session.role, session.workspaceId, await consentDeps());
  } catch (e) {
    logFailure("/consent", e);
    view = { state: "error", sentence: "The consent ledger could not be loaded. Nothing was changed. Try again in a moment.", stored: null, events: [], total: 0, receipts: 0, key: null };
  }
  if (view.state === "owner_only") {
    return (
      <main className="app-page">
        <h1>Consent ledger</h1>
        <p role="alert" className="app-error">{view.sentence}</p>
        <a className="app-button" href="/">Go to Today</a>
      </main>
    );
  }
  const upload = uploadResultView(q);
  return (
    <main className="app-page">
      <h1>Consent ledger</h1>
      <p className="app-lede">{view.sentence}</p>
      <p>{WHAT_IT_DOES}</p>
      {view.state === "error" ? (
        <section className="app-card" role="alert">
          <h2>Something went wrong</h2>
          <p>{view.sentence}</p>
          <form method="get">
            <button type="submit">Try again</button>
          </form>
        </section>
      ) : null}
      {view.stored ? <Check check={view.stored} label="Check of the stored ledger" /> : null}

      <section aria-labelledby="export-heading">
        <h2 id="export-heading">Download and check an export</h2>
        <p>The export is a JSON file with every consent event, every receipt signature and your public keys. It holds no names, phone numbers or email addresses.</p>
        <p>
          <a className="app-button" href="/api/consent/export" download>
            Download the ledger export
          </a>
        </p>
        <form method="post" action="/api/consent/verify" encType="multipart/form-data" className="auth-form">
          <label>
            Ledger export file
            <span className="auth-hint">A .json file downloaded from this page, up to 10 MB. The file is checked and not kept.</span>
            <input type="file" name="export" accept="application/json,.json" required />
          </label>
          <button type="submit">Check the file</button>
        </form>
        {upload ? <Check check={upload} id="upload-result" label="Check of the uploaded file" /> : null}
        <p className="app-muted">{WHAT_A_CHECK_FINDS}</p>
      </section>

      <section aria-labelledby="key-heading">
        <h2 id="key-heading">Your public signing key</h2>
        {view.key ? (
          <>
            <p>Anyone can use this key to check that a receipt was signed by your workspace. Key id: <code>{view.key.keyId}</code>.</p>
            <p>
              Fingerprint: <code className="consent-wrap">{view.key.fingerprint}</code>
            </p>
            <pre className="consent-key" aria-label="Public signing key in PEM format">{view.key.pem}</pre>
          </>
        ) : (
          <p>The signing key could not be loaded right now.</p>
        )}
      </section>

      <section aria-labelledby="events-heading">
        <h2 id="events-heading">Consent events</h2>
        {view.state === "empty" ? (
          <section className="app-card">
            <h3>No consent events yet</h3>
            <p>Create an event and put its sign-up poster on your booth. Each visitor who signs up adds an event here.</p>
            <a className="app-button" href="/events/new">Add an event</a>
          </section>
        ) : null}
        {view.total > view.events.length ? <p className="app-muted">Showing the newest {view.events.length} of {view.total}. The export holds them all.</p> : null}
        <ol className="app-list" reversed>
          {view.events.map((e, i) => (
            <li key={e.seq} className="app-card">
              <h3>
                Event {e.seq}: {e.what}
              </h3>
              {i === 0 ? <p className="pill plum spark-live">Newest event</p> : null}
              <dl className="consent-dl">
                <dt>Purpose</dt>
                <dd>{e.purpose}</dd>
                <dt>Channel</dt>
                <dd>{e.channel}</dd>
                <dt>When</dt>
                <dd>{e.at}</dd>
                <dt>Receipt</dt>
                <dd>
                  <code>{e.receipt}</code>
                </dd>
                <dt>Hash</dt>
                <dd>
                  <code className="consent-wrap">{e.hash}</code>
                </dd>
              </dl>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
