// /features (CR-01 task 54.3; CR1-R52.1, CR1-R52.3, CR1-R52.7, CR1-P5, OD-U, Addendum 16.8). Public showcase page. UNVERIFIED:
// Next.js is not installed here. One card per area of Addendum 16.8, from fixed copy in src/views/marketing.ts: no store, no AI
// call, so it works with the database stopped. Demo links open the page directly for a signed-in visitor and the demo
// sign-in otherwise (shellInput: the shell's cached session check, no query without a session cookie).
import "../../styles/pages/marketing.css";
import { shellInput } from "../../components/shell/shell-context.ts";
import { FEATURES_INTRO, REAL_AND_SIMULATED, featuresView } from "../../src/views/marketing.ts";
import { MarketingHero, NextSteps } from "../../components/marketing/marketing-hero.tsx";
import { FeatureCard } from "../../components/marketing/feature-card.tsx";
import { SimText } from "../../components/marketing/sim-text.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "Product · ActionPotential" };

const PATH = "/features";
const TONE: Record<string, string> = { Real: "leaf", Simulated: "plum", Optional: "glass" };

export default async function FeaturesPage() {
  const viewer = await shellInput(PATH);
  const features = featuresView(viewer.role !== null);
  return (
    <main className="ap-wrap mk-page">
      <MarketingHero
        kicker={FEATURES_INTRO.kicker}
        title={FEATURES_INTRO.title}
        lede={FEATURES_INTRO.lede}
        actions={[
          { text: "Try the demo", href: "/demo" },
          { text: "How it works", href: "/how-it-works" },
        ]}
      />

      <section className="card pad-lg tint-bg2 mk-real" aria-labelledby="mk-real-h">
        <p className="kicker">{REAL_AND_SIMULATED.kicker}</p>
        <h2 id="mk-real-h">{REAL_AND_SIMULATED.title}</h2>
        <ul className="grid3 mk-real-list">
          {REAL_AND_SIMULATED.items.map((item) => (
            <li key={item.label} className="mk-real-item">
              <span className={`pill ${TONE[item.label] ?? "plum"}`}>{item.label}</span>
              <p>
                <SimText text={item.text} />
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="mk-areas-h" className="mk-areas">
        <h2 id="mk-areas-h" className="visually-hidden">
          Product areas
        </h2>
        <div className="grid2">
          {features.map((f) => (
            <FeatureCard key={f.id} feature={f} />
          ))}
        </div>
      </section>

      <NextSteps
        title="See it with sample data"
        text="The demo opens a private copy of a sample business. Nothing in it is real, and nothing is ever sent."
        actions={[
          { text: "Try the demo", href: "/demo" },
          { text: "See pricing", href: "/pricing" },
        ]}
      />
    </main>
  );
}
