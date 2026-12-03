// /verify (CR-02 W2-I2; CR2-R29.1, CR2-R29.3, decision D2: nothing public). A signed-in member checks an export of their own
// workspace against its verification key bundle (verificationKeyBundle: key id, Ed25519 public key, stored checkpoints), by file
// or pasted text; the result names the first line of the ledger, the event, that breaks the chain. The form posts to
// /api/consent/verify?to=verify, which reads the export once and keeps nothing. Without a session the page reads nothing and
// sends the visitor to sign in (D2 supersedes CR1-R40.2's redirect to /trust#verify; the public Sample_Data verifier stays on
// /trust). Logic in src/views/verify.ts.
import "../../styles/pages/trust.css";
import { logFailure } from "../../src/web-log.ts";
import { sessionOrRedirect } from "../../src/web-data.ts";
import { verificationKeyBundle, type VerificationKeyBundle } from "../../src/modules/consent/ledger/contracts.ts";
import { sessionContext, VERIFY_ACTION, VERIFY_NOT_KEPT, VERIFY_WHAT_IT_FINDS, verifyPageView, verifyResultView } from "../../src/views/verify.ts";
import { AppPage } from "../../components/shell/app-page.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verify an export · ActionPotential" };

type Query = { check?: string; events?: string; matched?: string; newer?: string; seq?: string; reason?: string; to?: string };

export default async function VerifyPage({ searchParams }: { searchParams?: Promise<Query> }) {
  // The session first: nothing is read for a visitor who is not signed in (CR2-R29.3).
  const session = await sessionOrRedirect();
  let bundle: VerificationKeyBundle | null = null;
  try {
    // The session's own workspace only: no id from the request reaches the bundle (CR2-R29.3).
    bundle = await verificationKeyBundle(sessionContext(session));
  } catch (e) {
    logFailure("/verify", e);
  }
  const view = verifyPageView(bundle);
  const result = verifyResultView((await searchParams) ?? {});
  const owner = session.role === "owner";
  return (
    <AppPage
      kicker="Verify an export"
      title={view.sentence}
      lede={VERIFY_NOT_KEPT}
      className="verify-page"
      actions={
        owner ? (
          <a className="btn line" href="/consent">
            Back to the consent ledger
          </a>
        ) : null
      }
    >
      {view.state === "error" ? (
        <section className="app-card" role="alert" aria-label="The signing key could not be loaded">
          <h2>Something went wrong</h2>
          <p>{view.sentence}</p>
          <form method="get">
            <button type="submit">Try again</button>
          </form>
        </section>
      ) : null}

      {result ? (
        <section id="verify-result" aria-label="Result of the export check" className={`app-card consent-check ${result.ok ? "consent-ok" : "consent-break"}`} role={result.ok ? "status" : "alert"}>
          <h2>
            <span aria-hidden="true" className="shell-icon" /> {result.ok ? "Passed: " : "Failed: "}
            {result.title}
          </h2>
          <p>{result.message}</p>
          {result.note ? <p>{result.note}</p> : null}
        </section>
      ) : null}

      <section aria-labelledby="verify-form-heading" className="card pad verify-workspace">
        <h2 id="verify-form-heading">Check an export of this workspace</h2>
        {owner ? (
          <p>
            <a className="btn line" href="/api/consent/export" download>
              Download the ledger export
            </a>
          </p>
        ) : (
          <p>The owner downloads the export from the consent ledger page. Ask them for the file.</p>
        )}
        <form method="post" action={VERIFY_ACTION} encType="multipart/form-data" className="auth-form verify-workspace-form">
          <label>
            Ledger export file
            <span className="auth-hint">The .json file from the consent ledger page, up to 10 MB.</span>
            <input id="verify-export-file" type="file" name="export" accept="application/json,.json" />
          </label>
          <label>
            Or paste the export&apos;s text
            <span className="auth-hint">Used only when no file is chosen.</span>
            <textarea id="verify-export-text" name="pasted" rows={6} spellCheck={false} autoComplete="off" />
          </label>
          <button type="submit">Verify the export</button>
        </form>
        <p className="app-muted">{VERIFY_WHAT_IT_FINDS}</p>
      </section>

      {view.state === "ready" ? (
        <section aria-labelledby="verify-key-heading" className="card pad verify-bundle">
          <h2 id="verify-key-heading">This workspace&apos;s signing key and checkpoints</h2>
          <dl className="trust-panel-facts">
            <dt>Key id</dt>
            <dd>
              <code>{view.keyId}</code>
            </dd>
            <dt>Fingerprint</dt>
            <dd>
              <code className="consent-wrap">{view.fingerprint ?? "Not available"}</code>
            </dd>
            <dt>Public key</dt>
            <dd>
              <code className="consent-wrap" aria-label="Ed25519 public key in base64url">
                {view.publicKey}
              </code>
            </dd>
          </dl>
          {view.checkpoints.length > 0 ? (
            <>
              <h3 className="trust-panel-h3">
                Newest checkpoints ({view.checkpoints.length} of {view.totalCheckpoints})
              </h3>
              <ol className="trust-panel-checkpoints">
                {view.checkpoints.map((c) => (
                  <li key={c.seq}>
                    Events 1 to {c.seq}, head <code>{c.headHashShort}</code>, signed {c.signedAt}
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p>No checkpoint has been signed yet. One is signed every hour while new events arrive, and after each erasure.</p>
          )}
          <p className="app-muted">This key and these checkpoints are shown only to members of this workspace. Nothing here is published.</p>
        </section>
      ) : null}
    </AppPage>
  );
}
