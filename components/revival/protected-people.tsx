// Protected people on /revival (CR-01 task 28.4; CR1-R37.1, CR1-R37.2, OD-P = A, page spec D4 "Protected people"). A details
// card: the summary counts the stalled contacts the Consent_Gate stops, with the solid "Protected" pill; inside, one card per
// person with the reason. Names come from the view only when OD-P allows them (a Demo_Copy, or the owner on the Audit lens).
import type { ProtectedView } from "../../src/views/deal-autopsy.ts";

export function ProtectedPeople({ view }: { view: ProtectedView }) {
  return (
    <details className="card pad tint-sun protected-people">
      <summary className="protected-summary">
        <span>{view.summary}</span>
        <span className="pill solid">Protected</span>
      </summary>
      <ul className="grid2 protected-list">
        {view.people.map((p) => (
          <li key={p.key} className="card pad protected-card">
            <p className="protected-name">{p.title}</p>
            <p className="small">{p.reason}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
