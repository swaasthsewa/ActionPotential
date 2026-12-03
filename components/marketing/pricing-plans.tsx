// The plans on /pricing (CR-01 task 54.4; CR1-R52.4, CR1-R52.5, OD-X = A, OD-F): the monthly or yearly switch and one card per
// plan. Server component. The switch is two links (`/pricing` and `/pricing?billing=yearly`), so it works without script.
import type { PricingView } from "../../src/views/pricing.ts";
import { GST_TEXT } from "../../src/views/pricing.ts";

export function BillingSwitch({ billing }: { billing: NonNullable<PricingView["billing"]> }) {
  return (
    <nav className="mk-switch" aria-label="Billing period">
      {billing.options.map((o) => (
        <a key={o.billing} className={o.current ? "chip on" : "chip"} href={o.href} aria-current={o.current ? "page" : undefined}>
          {o.text}
        </a>
      ))}
    </nav>
  );
}

export function PlanCards({ plans }: { plans: PricingView["plans"] }) {
  return (
    <ul className="grid3 mk-plans" aria-label="Plans">
      {plans.map((p) => (
        <li key={p.code} className="card pad-lg seam-card mk-plan">
          <h3 id={`mk-plan-${p.code}-h`} className="mk-plan-name">
            {p.name}
          </h3>
          <p className="muted mk-plan-desc">{p.description}</p>
          {p.price ? (
            <div className="mk-price">
              <p>
                <span className="mk-price-amount">{p.price.amount}</span> <span className="mk-price-period">{p.price.period}</span>
              </p>
              <p className="small muted">{GST_TEXT}</p>
              {p.price.note ? <p className="small mk-price-note">{p.price.note}</p> : null}
            </div>
          ) : (
            <p className="mk-price-text">{p.priceText}</p>
          )}
          {p.features.length > 0 ? (
            <ul className="mk-plan-features">
              {p.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          ) : null}
          <a className="btn primary mk-plan-cta" href={p.cta.href}>
            <span>
              {p.cta.text}
              <span className="sr-suffix">: {p.name}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
