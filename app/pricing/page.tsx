// /pricing (CR-01 task 54.4; CR1-R52.1, CR1-R52.4, CR1-R52.5, CR1-R52.7, CR1-P5, OD-X = A, OD-F, Addendum 16.4 to 16.8).
// Public showcase page. UNVERIFIED: Next.js is not installed here. The logic is in src/views/pricing.ts (unit tested).
// It reads only the published_plans and published_service_charges views (src/views/pricing-store.ts), on the Web pool as
// ap_app, which holds SELECT on those two views and nothing on the plan tables. While no plan is published, and whenever the
// views cannot be read, the page shows the proposed plans and limits with "Pricing is being finalised. Contact us.", never
// an error page.
import "../../styles/pages/marketing.css";
import { logFailure } from "../../src/web-log.ts";
import { dataPool, publicContact, signupOpen } from "../../src/web-data.ts";
import { readPublishedPricing } from "../../src/views/pricing-store.ts";
import { parseBilling, pricingView, type PricingSource } from "../../src/views/pricing.ts";
import { MarketingHero, NextSteps } from "../../components/marketing/marketing-hero.tsx";
import { BillingSwitch, PlanCards } from "../../components/marketing/pricing-plans.tsx";
import { ChargesList, LimitsTable, PricingFaq } from "../../components/marketing/pricing-details.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pricing · ActionPotential" };

async function loadSource(): Promise<PricingSource> {
  try {
    return { ok: true, ...(await readPublishedPricing(await dataPool())) };
  } catch (e) {
    logFailure("/pricing", e);
    return { ok: false };
  }
}

/** The sign-up rule; a config that cannot be read keeps sign-up closed, so the page still renders. */
function signupOpenOrClosed(): boolean {
  try {
    return signupOpen();
  } catch (e) {
    logFailure("/pricing signup", e);
    return false;
  }
}

function contactOrNull(): string | null {
  try {
    return publicContact();
  } catch (e) {
    logFailure("/pricing contact", e);
    return null;
  }
}

export default async function PricingPage({ searchParams }: { searchParams?: Promise<{ billing?: string | string[] }> }) {
  const q = (await searchParams) ?? {};
  const view = pricingView({ source: await loadSource(), billing: parseBilling(q.billing), contact: contactOrNull(), signupOpen: signupOpenOrClosed() });
  return (
    <main className="ap-wrap mk-page">
      <MarketingHero kicker="Pricing" title="Plans and prices" lede={view.lede} actions={[]}>
        {view.notice ? (
          <div className="card pad tint-sun mk-notice" role="status">
            <p className="mk-notice-text">{view.notice.text}</p>
            {view.notice.contact ? (
              <p>
                <a href={view.notice.contact.href}>{view.notice.contact.text}</a>
              </p>
            ) : (
              <p>{view.notice.noContact}</p>
            )}
          </div>
        ) : null}
      </MarketingHero>

      <section className="mk-section" aria-labelledby="mk-plans-h">
        <div className="flex-between mk-section-head">
          <h2 id="mk-plans-h">Plans</h2>
          {view.billing ? <BillingSwitch billing={view.billing} /> : null}
        </div>
        <PlanCards plans={view.plans} />
        <p className="small muted">
          Judging or just looking? <a href="/demo">The demo</a> is free, uses sample data, and is never refused because of a limit.
        </p>
      </section>

      <section className="mk-section" aria-labelledby="mk-limits-h">
        <div className="mk-section-head">
          <h2 id="mk-limits-h">Compare the limits</h2>
          <p className="muted">A hard limit stops the action and says why. A soft limit lets it go ahead and counts the extra use.</p>
        </div>
        <LimitsTable limits={view.limits} />
      </section>

      <section className="mk-section" aria-labelledby="mk-charges-h">
        <div className="mk-section-head">
          <h2 id="mk-charges-h">Service charges</h2>
        </div>
        <ChargesList charges={view.charges} />
      </section>

      <section className="mk-section" aria-labelledby="mk-faq-h">
        <div className="mk-section-head">
          <h2 id="mk-faq-h">Questions</h2>
        </div>
        <PricingFaq faq={view.faq} />
      </section>

      <NextSteps
        title="See what you would be paying for"
        text="Open a private demo copy with sample data, or read how the three workflows run."
        actions={[
          { text: "Try the demo", href: "/demo" },
          { text: "How it works", href: "/how-it-works" },
        ]}
      />
    </main>
  );
}
