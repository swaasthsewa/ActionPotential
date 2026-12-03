// The Passport wallet and the "Live record and erasure check" card (CR-01 task 34.1; CR1-R41.1 to CR1-R41.3, CR1-R42.3, CR1-R42.4,
// page spec D5 "Passport wallet"). Server component; the model is passportView in src/views/passport.ts. Every value is a React
// text node. With `actions` null (the sample on `/trust`) the buttons are shown disabled with the reason, and nothing posts.
// Styles: styles/pages/trust.css (.passport-*).
// WorkspaceWallet (CR-02 W1-I1; CR2-R15.1) is the same wallet for a signed-in workspace on `/consent#passport-wallet`: its receipts
// by purpose and the newest receipts, with no withdraw or erase buttons (those belong to the person). Model: src/views/consent-wallet.ts.
import { Fragment } from "react";
import { ERASURE_EXPLAINER, type PassportView } from "../../src/views/passport.ts";
import { WALLET_ERROR, WALLET_HEADING, WALLET_HOW, WALLET_SAMPLE_LINK, type ConsentWalletView } from "../../src/views/consent-wallet.ts";

export interface PassportActions {
  /** POST target for "Withdraw this purpose" and "Withdraw everything". */
  withdraw: string;
  /** GET link for "Download my data (JSON)". */
  exportHref: string;
  /** POST target for "Erase my personal details". */
  erase: string;
}

const SAMPLE_REASON = "Sample data: these buttons work on a real receipt link.";

export function Passport({ view, actions, sample = false }: { view: PassportView; actions: PassportActions | null; sample?: boolean }) {
  const live = actions !== null;
  return (
    <div id={sample ? "sample-passport" : "passport-wallet"} className="passport-grid">
      <article className="passport-wallet" aria-labelledby={sample ? "sample-passport-business" : "passport-business"}>
        <header className="passport-head">
          <div className="passport-head-row">
            <span className="pill solid">Consent passport</span>
            {sample ? <span className="sim-tag passport-sample">Sample data</span> : null}
            <span className="passport-key mono" title="The signing key id of this receipt">
              Key {view.keyIdShort}
            </span>
          </div>
          <h2 id={sample ? "sample-passport-business" : "passport-business"} className="passport-business">
            {view.businessName}
          </h2>
          <p className="passport-holder">{view.holderLine}</p>
        </header>

        <div className="passport-body">
          <h3 className="visually-hidden">What you agreed to</h3>
          <ul className="passport-purposes">
            {view.purposes.map((p) => (
              <li key={p.purpose} className="card pad tint-bg2 passport-purpose" data-purpose={p.purpose}>
                <div className="passport-purpose-top">
                  <h4 className="passport-purpose-words">{p.words}</h4>
                  <span className={`pill ${p.pill.tone}`}>{p.pill.text}</span>
                </div>
                <dl className="passport-dl">
                  <dt>Status</dt>
                  <dd>{p.status}</dd>
                  <dt>When</dt>
                  <dd>{p.when}</dd>
                  <dt>Where</dt>
                  <dd>{p.where}</dd>
                  <dt>How</dt>
                  <dd>{p.how}</dd>
                  <dt>Channel</dt>
                  <dd>{p.channels}</dd>
                </dl>
                <p className="small muted passport-retention">{p.retention}</p>
                {p.withdraw ? (
                  live ? (
                    <form method="post" action={actions.withdraw} className="passport-withdraw">
                      <input type="hidden" name="which" value={p.withdraw.which} />
                      <input type="hidden" name="receiptId" value={p.withdraw.receiptId} />
                      <button type="submit" className="btn line sm">
                        {p.withdraw.label}
                      </button>
                    </form>
                  ) : (
                    <button type="button" className="btn line sm" disabled>
                      {p.withdraw.label}
                    </button>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </div>

        <footer className="passport-foot">
          <div className="passport-actions">
            {view.canWithdrawAll ? (
              live ? (
                <form method="post" action={actions.withdraw}>
                  <input type="hidden" name="which" value="all" />
                  <button type="submit" className="btn primary">
                    Withdraw everything
                  </button>
                </form>
              ) : (
                <button type="button" className="btn primary" disabled>
                  Withdraw everything
                </button>
              )
            ) : null}
            {live ? (
              <a className="btn line" href={actions.exportHref} download>
                Download my data (JSON)
              </a>
            ) : (
              <button type="button" className="btn line" disabled>
                Download my data (JSON)
              </button>
            )}
          </div>
          {view.erase ? (
            live ? (
              <details className="passport-erase">
                <summary className="btn line">Erase my personal details</summary>
                <div className="passport-erase-body">
                  <p className="small">{view.erase.note}</p>
                  <p className="small">The record of what you agreed to stays, without your details, as proof. This cannot be undone.</p>
                  <form method="post" action={actions.erase}>
                    <button type="submit" className="btn primary">
                      Yes, erase my personal details
                    </button>
                  </form>
                </div>
              </details>
            ) : (
              <button type="button" className="btn line" disabled>
                Erase my personal details
              </button>
            )
          ) : (
            <p className="small passport-erased-note">Your personal details were erased. The signed record stays, without them, as proof.</p>
          )}
          {live ? null : <p className="small muted">{SAMPLE_REASON}</p>}
          <p className="small passport-grievance">{view.grievanceLine}</p>
        </footer>
      </article>

      <section className="card pad seam-card passport-check" aria-labelledby={sample ? "sample-check-h" : "passport-check-h"}>
        <p className="kicker">Live record and erasure check</p>
        <span className={`pill ${view.check.pill.tone}`}>{view.check.pill.text}</span>
        <h3 id={sample ? "sample-check-h" : "passport-check-h"}>How erasure keeps the ledger signatures valid</h3>
        <p className="small">{ERASURE_EXPLAINER}</p>
        <p className="small passport-chain">{view.check.chainSentence}</p>
        <pre className="passport-json" aria-label="Current state of this receipt as JSON" tabIndex={0}>
          {view.check.json}
        </pre>
        {view.check.events.length > 0 ? (
          <>
            <h4 className="passport-events-h">Ledger events for this receipt</h4>
            <ol className="passport-events">
              {view.check.events.map((e) => (
                <li key={e.seq}>
                  <span className="mono">Seq #{e.seq}</span> {e.text} <span className="mono muted passport-event-hash">{e.hash}</span>
                  {e.isNew ? <span className="pill coral passport-new">New event</span> : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
      </section>
    </div>
  );
}

/** The workspace's Passport wallet on `/consent`. With `view` null (the ledger could not be read) the anchor still lands on the card. */
export function WorkspaceWallet({ view }: { view: ConsentWalletView | null }) {
  return (
    <section id="passport-wallet" className="passport-wallet workspace-wallet" aria-labelledby="wallet-h">
      <header className="passport-head">
        <div className="passport-head-row">
          <span className="pill solid">Consent passport</span>
          {view?.keyIdShort ? (
            <span className="passport-key mono" title="The signing key id of this workspace">
              Key {view.keyIdShort}
            </span>
          ) : null}
        </div>
        <h2 id="wallet-h" className="passport-business">
          {WALLET_HEADING}
        </h2>
        <p className="passport-holder">{view ? view.sentence : WALLET_ERROR}</p>
      </header>

      {view ? (
        <div className="passport-body wallet-body">
          {view.chain ? <span className={`pill ${view.chain.tone} wallet-chain`}>{view.chain.text}</span> : null}
          {view.purposes.length > 0 ? (
            <>
              <h3 className="wallet-latest-h">Receipts by purpose</h3>
              <dl className="passport-dl wallet-counts">
                {view.purposes.map((p) => (
                  <Fragment key={p.purpose}>
                    <dt>{p.label}</dt>
                    <dd data-purpose={p.purpose}>{p.words}</dd>
                  </Fragment>
                ))}
              </dl>
            </>
          ) : null}
          {view.latest.length > 0 ? (
            <>
              <h3 className="wallet-latest-h">Newest receipts</h3>
              <ul className="passport-purposes wallet-latest">
                {view.latest.map((r) => (
                  <li key={r.receipt} className="card pad tint-bg2 passport-purpose" data-receipt={r.receipt}>
                    <div className="passport-purpose-top">
                      <h4 className="passport-purpose-words">{r.href ? <a href={r.href}>{r.person}</a> : r.person}</h4>
                      <span className={`pill ${r.pill.tone}`}>{r.pill.text}</span>
                    </div>
                    <dl className="passport-dl">
                      <dt>Purpose</dt>
                      <dd>{r.purpose}</dd>
                      <dt>Channel</dt>
                      <dd>{r.channel}</dd>
                      <dt>How</dt>
                      <dd>{r.how}</dd>
                      <dt>When</dt>
                      <dd>{r.when}</dd>
                      <dt>Receipt</dt>
                      <dd>
                        <code>{r.receipt}</code>
                      </dd>
                    </dl>
                  </li>
                ))}
              </ul>
              {view.moreLine ? <p className="small muted">{view.moreLine}</p> : null}
            </>
          ) : null}
        </div>
      ) : null}

      <footer className="passport-foot">
        <p className="small">{WALLET_HOW}</p>
        <div className="passport-actions">
          <a className="btn line" href={WALLET_SAMPLE_LINK.href}>
            {WALLET_SAMPLE_LINK.label}
          </a>
        </div>
      </footer>
    </section>
  );
}
