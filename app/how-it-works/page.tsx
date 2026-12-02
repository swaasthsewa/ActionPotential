// /how-it-works (CR-01 task 54.2; CR1-R52.1, CR1-R52.2, CR1-P5, Addendum 12.5 and 16.8). Public showcase page. UNVERIFIED:
// Next.js is not installed here. The three workflows are fixed copy (src/views/marketing.ts): no store, no AI call, so the page
// works with the database stopped. The only thing read is who is looking, through the shell's cached session check (no query
// without a session cookie): a signed-in visitor's step links open the pages directly, and anyone else's open the demo sign-in.
import "../../styles/pages/marketing.css";
import { shellInput } from "../../components/shell/shell-context.ts";
import { HOW_IT_WORKS_CLOSING, HOW_IT_WORKS_INTRO, howItWorksView } from "../../src/views/marketing.ts";
import { MarketingHero, NextSteps } from "../../components/marketing/marketing-hero.tsx";
import { WorkflowSection } from "../../components/marketing/workflow-section.tsx";

export const dynamic = "force-dynamic";
export const metadata = { title: "How it works · ActionPotential" };

const PATH = "/how-it-works";

export default async function HowItWorksPage() {
  const viewer = await shellInput(PATH);
  const workflows = howItWorksView(viewer.role !== null);
  return (
    <main className="ap-wrap mk-page">
      <MarketingHero
        kicker={HOW_IT_WORKS_INTRO.kicker}
        title={HOW_IT_WORKS_INTRO.title}
        lede={HOW_IT_WORKS_INTRO.lede}
        actions={[
          { text: "Try the demo", href: "/demo" },
          { text: "See every feature", href: "/features" },
        ]}
      >
        <nav className="flex-wrap mk-jump" aria-label="Workflows on this page">
          {workflows.map((w) => (
            <a key={w.id} className="chip" href={`#${w.id}`}>
              {w.kicker}: {w.title}
            </a>
          ))}
        </nav>
      </MarketingHero>

      {workflows.map((w) => (
        <WorkflowSection key={w.id} workflow={w} />
      ))}

      <NextSteps
        title="Try it with sample data"
        text="Each demo copy is private, holds sample data only, and is deleted after 24 hours."
        actions={[
          { text: "Try the demo", href: "/demo" },
          { text: "See pricing", href: "/pricing" },
        ]}
      />

      <section className="grid2 mk-closing" aria-label="What ActionPotential does not do">
        {HOW_IT_WORKS_CLOSING.map((c, i) => (
          <div key={c.title} className={i === 0 ? "card pad tint-leaf" : "card pad tint-plum"}>
            <h2 className="mk-closing-title">{c.title}</h2>
            <p>{c.body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
