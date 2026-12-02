// The public showcase home (CR-01 tasks 37.1 and 37.2; CR1-R25.3 to CR1-R25.5, Addendum 15.14 D1 and 16.8). Server component.
// `/` renders it for anyone without a session, and `/?view=showcase` for a demo-copy member. Layout: the two-column hero (pills,
// h1, lead, the launch card; the Venn on the right), then the X-ray curtain, the playground, the product cycle and the two
// teasers, 42 px apart. Everything comes from src/views/showcase.ts, which reads only Sample_Data (CR1-P5).
// Demo sign-ins are plain forms that post `persona` and `next` to /api/auth/demo, so they work before any script loads.
// Styles: styles/pages/showcase.css; the islands bring styles/pages/showcase-islands.css.
import "../../styles/pages/showcase.css";
import type { ReactNode } from "react";
import type { DemoStart, ShowcaseHomeView } from "../../src/views/showcase.ts";
import { Icon } from "../icons/icon.tsx";
import { Venn } from "./venn.tsx";
import { XrayCurtain } from "./xray-curtain.tsx";
import { Playground } from "./playground.tsx";

/** A demo sign-in as a form: hidden `persona` and `next`, and one submit button that carries the look. */
function StartForm({ start, className, children }: { start: DemoStart; className: string; children: ReactNode }) {
  return (
    <form className="showcase-start" method="post" action={start.action}>
      <input type="hidden" name="persona" value={start.persona} />
      <input type="hidden" name="next" value={start.next} />
      <button type="submit" className={className}>
        {children}
      </button>
    </form>
  );
}

function CycleBody({ n, title, text }: { n: number; title: string; text: string }) {
  return (
    <>
      <span className="cycle-n" aria-hidden="true">
        {n}
      </span>
      <span className="cycle-title">{title}</span>
      <span className="small muted cycle-text">{text}</span>
    </>
  );
}

export function ShowcaseHome({ view }: { view: ShowcaseHomeView }) {
  return (
    <main className="ap-wrap showcase-page">
      <section className="hero-grid" aria-labelledby="showcase-h1">
        <div className="hero-copy">
          <ul className="hero-pills" aria-label="Highlights">
            {view.pills.map((p) => (
              <li key={p.text} className={`pill ${p.tone}`}>
                {p.spark ? <span className="spark-dot" aria-hidden="true" /> : null}
                {p.text}
              </li>
            ))}
          </ul>
          <h1 id="showcase-h1" className="hero-title">
            {view.h1}
          </h1>
          <p className="hero-lead">{view.lead}</p>

          <section className="card pad tint-bg2 launch-card" aria-labelledby="launch-h">
            <div className="flex-between launch-head">
              <h2 id="launch-h" className="launch-title">
                {view.launch.title}
              </h2>
              <span className="sim-tag">
                <Icon name="simulated" />
                {view.launch.tag}
              </span>
            </div>
            {view.launch.buttons ? (
              <ul className="launch-buttons">
                {view.launch.buttons.map((b) => (
                  <li key={b.label}>
                    <StartForm start={b.start} className={b.primary ? "btn primary" : "btn line"}>
                      {b.label}
                    </StartForm>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="small muted launch-note">{view.launch.note}</p>
          </section>
        </div>
        <div className="hero-venn">
          <Venn counts={view.venn} />
        </div>
      </section>

      <XrayCurtain sample={view.curtain} />

      <Playground presets={view.presets} />

      <section className="cycle-section" aria-labelledby="cycle-h">
        <p className="kicker">{view.cycle.kicker}</p>
        <h2 id="cycle-h">{view.cycle.h2}</h2>
        <ul className="grid4 cycle-grid">
          {view.cycle.cards.map((c) => (
            <li key={c.n} className="cycle-item">
              {c.to.kind === "link" ? (
                <a className="card pad lift cycle-card" href={c.to.href}>
                  <CycleBody n={c.n} title={c.title} text={c.text} />
                </a>
              ) : (
                <StartForm start={c.to} className="card pad lift cycle-card">
                  <CycleBody n={c.n} title={c.title} text={c.text} />
                </StartForm>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="showcase-teasers">
        <section className="card pad-lg seam-card steps-teaser" aria-labelledby="steps-h">
          <p className="kicker">{view.steps.kicker}</p>
          <h2 id="steps-h">{view.steps.h2}</h2>
          <ol className="steps-list">
            {view.steps.items.map((s) => (
              <li key={s.n} className="steps-item">
                <span className="cycle-n" aria-hidden="true">
                  {s.n}
                </span>
                <span className="steps-body">
                  <strong className="steps-title">{s.title}</strong>
                  <span className="small muted">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
          <a className="btn line sm" href={view.steps.link.href}>
            {view.steps.link.label}
          </a>
        </section>
        <section className="card pad-lg tint-glass pricing-teaser" aria-labelledby="pricing-h">
          <p className="kicker">{view.pricing.kicker}</p>
          <h2 id="pricing-h">{view.pricing.h2}</h2>
          <p className="muted">{view.pricing.text}</p>
          <a className="btn primary sm" href={view.pricing.link.href}>
            {view.pricing.link.label}
          </a>
        </section>
      </div>
    </main>
  );
}
