// /consent (task 24; CR-01 tasks 32.1 and 33.2): the owner's Consent_Ledger, the stored-ledger check, the Tamper_Lab on the
// workspace's exported copy (CR1-R39), the latest signed checkpoint (CR1-R40.1), the open erasure requests with "Complete erasure"
// and "Export this person" (CR1-R42.4), the uploaded-export check, the Ledger_Export download and the Workspace public signing
// key. Not legal advice (AC-R39.5, in the legal strip). Logic in src/views/consent.ts, src/views/tamper-lab.ts and
// src/views/erasure.ts. CR-02 W1-I1 (CR2-R15.1): the Passport wallet at #passport-wallet (Judge_Tour step 8), from
// src/views/consent-wallet.ts, with names read for the owner only. CR-02 W2-I2 (CR2-R29.2): the Trust panel at #trust-panel (chain
// head, latest checkpoints, "Verify an export" to /verify), with the Judge Mode highlight in a demo copy; the bundle is read for
// the session's own workspace only (CR2-R29.3). W2-I3 (CR2-R32.4): on the V1 shell (AppPage: the h1 is "Consent ledger:
// <sentence>"), keeping the wallet.
import "../../styles/pages/trust.css";
import { logFailure } from "../../src/web-log.ts";
import { consentDeps, isDemoCopy, openErasureRequests, sessionOrRedirect, workspaceClient } from "../../src/web-data.ts";
import { verificationKeyBundle, type VerificationKeyBundle } from "../../src/modules/consent/ledger/contracts.ts";
import { sessionContext } from "../../src/views/verify.ts";
import { trustPanelView } from "../../src/views/trust-panel.ts";
import { AppPage } from "../../components/shell/app-page.tsx";
import { TrustPanel } from "../../components/trust/trust-panel.tsx";
import { createPgWalletNames } from "../../src/views/consent-wallet-store.ts";
import { consentPageView, formatUtc, uploadResultView, WHAT_A_CHECK_FINDS, WHAT_IT_DOES, type CheckView, type ConsentPageView } from "../../src/views/consent.ts";
import { erasureRequestViews, type ErasureRequestView } from "../../src/views/erasure.ts";
import { PURPOSE_LABELS } from "../../src/views/approvals.ts";
import { ownerOnlyView } from "../../src/views/error-pages.ts";
import { systemNow } from "../../src/platform/clock/index.ts";
import { OwnerOnly } from "../../components/owner-only.tsx";
import { TamperLab } from "../../components/trust/tamper-lab.tsx";
import { ErasureRequests } from "../../components/trust/erasure-requests.tsx";
import { WorkspaceWallet } from "../../components/trust/passport.tsx";

const LAB_INTRO = "Verify your exported ledger, or change this copy of it to see exactly where verification fails.";
const LAB_NOTE = "The stored ledger is append-only and protected by a trigger. Changes here touch only the exported copy.";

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
    view = await consentPageView(session.role, session.workspaceId, { ...(await consentDeps()), personNames: createPgWalletNames(await workspaceClient()) });
  } catch (e) {
    logFailure("/consent", e);
    view = { state: "error", sentence: "The consent ledger could not be loaded. Nothing was changed. Try again in a moment.", stored: null, events: [], total: 0, receipts: 0, key: null };
  }
  // The Trust panel's checkpoints and key id, from the session's own workspace's bundle; a failed read still offers /verify.
  let bundle: VerificationKeyBundle | null | "error" = null;
  let demo = false;
  if (view.state !== "error") {
    const [b, d] = await Promise.allSettled([verificationKeyBundle(sessionContext(session)), isDemoCopy(session.workspaceId)]);
    if (b.status === "fulfilled") bundle = b.value;
    else {
      bundle = "error";
      logFailure("/consent trust panel", b.reason);
    }
    demo = d.status === "fulfilled" && d.value;
  }
  let requests: ErasureRequestView[] | null = null;
  try {
    requests = erasureRequestViews(await openErasureRequests(session.workspaceId), systemNow());
  } catch (e) {
    logFailure("/consent erasure requests", e);
  }
  if (view.state === "owner_only") {
    return (
      <AppPage kicker="Consent ledger" title="For the owner only" className="consent-page">
        <p role="alert" className="app-error">
          {view.sentence}
        </p>
        <a className="app-button" href="/">Go to Today</a>
      </AppPage>
    );
  }
  const upload = uploadResultView(q);
  return (
    <AppPage kicker="Consent ledger" title={view.sentence} lede={WHAT_IT_DOES} className="consent-page">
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

      {view.state !== "error" ? <TrustPanel view={trustPanelView({ head: view.head ?? null, bundle, demo })} /> : null}

      {view.lab ? (
        <TamperLab copy={view.lab.copy} initial={view.lab.initial} labels={PURPOSE_LABELS} endpoint="/api/consent/verify" headingLevel={2} intro={LAB_INTRO} note={LAB_NOTE} idPrefix="consent-lab" />
      ) : null}

      {view.state === "ready" || view.state === "empty" ? (
        <section aria-labelledby="checkpoint-heading" className="card pad consent-checkpoint">
          <h2 id="checkpoint-heading">Latest signed checkpoint</h2>
          {view.checkpoint ? (
            <>
              <p>{view.checkpoint.sentence}</p>
              <dl>
                <dt>Covers</dt>
                <dd>Seq 1 to {view.checkpoint.seq}</dd>
                <dt>Head hash</dt>
                <dd>
                  <code>{view.checkpoint.headHashShort}</code>
                </dd>
                <dt>Key id</dt>
                <dd>
                  <code>{view.checkpoint.keyId}</code>
                </dd>
                <dt>Signed</dt>
                <dd>{formatUtc(view.checkpoint.at)}</dd>
                <dt>Signature</dt>
                <dd>
                  <span className={`pill ${view.checkpoint.signatureValid ? "leaf" : "coral"}`}>{view.checkpoint.signatureValid ? "Signature valid" : "Signature not valid"}</span>
                </dd>
              </dl>
            </>
          ) : (
            <p>No checkpoint has been written yet. One is signed every hour while new events arrive, and after each erasure.</p>
          )}
        </section>
      ) : null}

      <WorkspaceWallet view={view.wallet ?? null} />

      <ErasureRequests requests={requests} headingLevel={2} />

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
                  <code>{e.receipt}</code>{" "}
                  <a href={`/exports/receipt/${e.receiptId}`}>Print this receipt</a>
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
    </AppPage>
  );
}
