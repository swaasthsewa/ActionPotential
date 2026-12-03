// The Trust panel on /consent (CR-02 W2-I2; CR2-R29.2): the chain head, the latest signed checkpoints and the way to /verify. In a
// demo copy it carries the Judge Mode highlight (`judge-spot`, styles/pages/trust.css) with one line of what to try. A server
// component: no state, no script. The view comes from src/views/trust-panel.ts.
import type { TrustPanelView } from "../../src/views/trust-panel.ts";

export function TrustPanel({ view }: { view: TrustPanelView }) {
  return (
    <section id={view.id} aria-labelledby="trust-panel-heading" className={view.judge ? "card pad trust-panel judge-spot" : "card pad trust-panel"} data-judge-spot={view.judge ? "true" : undefined}>
      {view.judge ? <p className="pill plum judge-spot-label">{view.judge}</p> : null}
      <h2 id="trust-panel-heading">Trust</h2>
      <p>{view.sentence}</p>
      <dl className="trust-panel-facts">
        <dt>Chain head</dt>
        <dd>
          {view.head ? (
            <>
              Event {view.head.seq}, hash <code>{view.head.hashShort}</code>
            </>
          ) : (
            "No events yet"
          )}
        </dd>
        {view.keyId ? (
          <>
            <dt>Signing key id</dt>
            <dd>
              <code>{view.keyId}</code>
            </dd>
          </>
        ) : null}
      </dl>
      {view.checkpoints.length > 0 ? (
        <>
          <h3 className="trust-panel-h3">Latest checkpoints</h3>
          <ol className="trust-panel-checkpoints">
            {view.checkpoints.map((c) => (
              <li key={c.seq}>
                Events 1 to {c.seq}, head <code>{c.headHashShort}</code>, signed {c.signedAt}
              </li>
            ))}
          </ol>
        </>
      ) : null}
      <p>
        <a className="app-button" href={view.verifyHref}>
          Verify an export
        </a>
      </p>
    </section>
  );
}
