// One Deal_Autopsy card (CR-01 tasks 28.1 to 28.3; CR1-R36.1 to CR1-R36.5, CR1-R35.3 on the Audit lens; page spec D4). The
// pills, the name and organisation, the autopsy finding (with *Simulated* when a Simulator read it), the link to the person's
// stitch, the seismograph, the why-now form with its preflight strip, and on the Audit lens the checks with their acceptance
// criteria, the stall reading and the interaction dates. The view is src/views/deal-autopsy.ts.
import type { AutopsyCardView } from "../../src/views/deal-autopsy.ts";
import { FINDING_LABEL } from "../../src/views/deal-autopsy.ts";
import { Simulated, StatusBadge } from "../shell.tsx";
import { Seismograph } from "./seismograph.tsx";
import { ReviveForm } from "./revive-form.tsx";
import { CheckMark } from "./preflight-strip.tsx";

export function AutopsyCard({ card }: { card: AutopsyCardView }) {
  const id = `deal-${card.opportunityId}`;
  return (
    <article className="autopsy" aria-labelledby={`${id}-h`}>
      <div className="autopsy-pills">
        <span className="pill coral autopsy-pill">{card.scorePill}</span>
        <span className={`pill ${card.basisPill.tint} autopsy-pill`}>{card.basisPill.text}</span>
        {card.quotedPill ? <span className="pill glass autopsy-pill">{card.quotedPill}</span> : null}
        {/* The deal's status as a badge with its icon (CR1-R12.1), as on the other pages. */}
        <StatusBadge kind="stalled" />
      </div>
      <h2 id={`${id}-h`} className="autopsy-name">
        {card.heading}
      </h2>
      <p className="autopsy-summary">{card.summary}</p>
      <p className="autopsy-finding">
        <strong>{FINDING_LABEL}</strong> <span className="autopsy-finding-text">{card.finding}</span>
        {card.findingSimulated ? (
          <>
            {" "}
            <Simulated />
          </>
        ) : null}
      </p>
      <p>
        <a className="btn line sm" href={card.stitch.href}>
          {card.stitch.label}
        </a>
      </p>
      <Seismograph model={card.seismograph} />
      <ReviveForm form={card.form} idPrefix={id} />
      {card.audit ? (
        <section className="card pad tint-bg2 autopsy-audit" aria-labelledby={`${id}-audit`}>
          <h3 id={`${id}-audit`}>DPDP audit</h3>
          <dl className="audit-list">
            <div>
              <dt>Lawful basis and methods</dt>
              <dd>
                {card.audit.basisMethods.map((b) => (
                  <span key={b.channel} className="audit-line">
                    {b.channel}: {b.methods}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt>Stall reason</dt>
              <dd>{card.audit.stallReading}</dd>
            </div>
          </dl>
          <h4 className="audit-sub">Preflight checks (CR1-R36.5)</h4>
          <ul className="audit-checks">
            {card.audit.checks.map((c) => (
              <li key={c.id} data-check={c.id}>
                <CheckMark state={c.state} /> <span className="audit-check-label">{c.label}</span>: {c.reason} <span className="mono small audit-ac">{c.acIds.join(", ")}</span>
              </li>
            ))}
          </ul>
          <details className="audit-dates">
            <summary>Interaction dates ({card.audit.interactionDates.length})</summary>
            <ol className="small">
              {card.audit.interactionDates.map((d) => (
                <li key={d.key}>{d.text}</li>
              ))}
            </ol>
          </details>
        </section>
      ) : null}
    </article>
  );
}
