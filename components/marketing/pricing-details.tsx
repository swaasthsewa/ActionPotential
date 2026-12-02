// The limits table, the service charges and the FAQ on /pricing (CR-01 task 54.4; CR1-R52.4, CR1-R56.6, CR1-R58.1). Server
// components. Below 720 px the table stacks into one block per limit, and each value carries its plan name (data-plan, shown
// by styles/pages/marketing.css), so nothing scrolls sideways at 320 px.
import type { PricingView } from "../../src/views/pricing.ts";

export function LimitsTable({ limits }: { limits: PricingView["limits"] }) {
  return (
    <div className="mk-limits-wrap">
      <table className="mk-limits">
        <caption className="visually-hidden">Limits by plan. {limits.note}</caption>
        <thead>
          <tr>
            <th scope="col">Limit</th>
            {limits.columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {limits.rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">
                <span className="mk-limit-label">{r.label}</span>
                <span className="small muted mk-limit-hint">{r.hint}</span>
              </th>
              {r.cells.map((c) => (
                <td key={c.plan} data-plan={c.plan}>
                  <span className="mk-limit-value">{c.text}</span>
                  {c.mode ? <span className="small muted mk-limit-mode">{c.mode}</span> : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">{limits.note}</p>
    </div>
  );
}

export function ChargesList({ charges }: { charges: PricingView["charges"] }) {
  return (
    <>
      <ul className="grid2 mk-charges">
        {charges.items.map((c) => (
          <li key={c.code} className="card pad mk-charge">
            <div className="flex-between">
              <h3 className="mk-charge-name">{c.name}</h3>
              <span className="pill plum">{c.kind}</span>
            </div>
            <p className="muted">{c.description}</p>
            <p className="mk-charge-price">{c.price}</p>
          </li>
        ))}
      </ul>
      <p className="small muted">{charges.note}</p>
    </>
  );
}

export function PricingFaq({ faq }: { faq: PricingView["faq"] }) {
  return (
    <div className="mk-faq">
      {faq.map((f) => (
        <details key={f.id} id={`faq-${f.id}`} className="card pad mk-faq-item">
          <summary>{f.question}</summary>
          <div className="mk-faq-answer">
            {f.answer.map((a) => (
              <p key={a}>{a}</p>
            ))}
            {f.list.length > 0 ? (
              <ul>
                {f.list.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </details>
      ))}
    </div>
  );
}
