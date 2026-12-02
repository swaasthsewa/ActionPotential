// One workflow on /how-it-works (CR-01 task 54.2; CR1-R52.2): the header, the step diagram and the numbered step list, each
// step with a link to its page in a demo copy. Server component; the words and links come from howItWorksView.
import type { WorkflowView } from "../../src/views/marketing.ts";
import { FlowDiagram } from "./flow-diagram.tsx";
import { SimText } from "./sim-text.tsx";

export function WorkflowSection({ workflow }: { workflow: WorkflowView }) {
  const headingId = `mk-${workflow.id}-h`;
  return (
    <section id={workflow.id} className={`card pad-lg seam-card mk-workflow mk-tone-${workflow.tone}`} aria-labelledby={headingId}>
      <header className="mk-workflow-head">
        <p className="kicker">{workflow.kicker}</p>
        <h2 id={headingId}>{workflow.title}</h2>
        <p className="muted mk-lede">{workflow.lede}</p>
      </header>
      <div className="mk-workflow-body">
        <FlowDiagram id={workflow.id} labels={workflow.steps.map((s) => s.short)} tone={workflow.tone} label={workflow.diagramLabel} />
        <ol className="mk-steps">
          {workflow.steps.map((s) => (
            <li key={s.n} className="mk-step">
              <span className="mk-step-n" aria-hidden="true">
                {s.n}
              </span>
              <div className="mk-step-body">
                <h3>
                  <span className="visually-hidden">Step {s.n}: </span>
                  {s.title}
                </h3>
                <p>
                  <SimText text={s.body} />
                </p>
                <a className="mk-step-link" href={s.link.href}>
                  {s.link.text}
                  <span aria-hidden="true"> →</span>
                </a>
              </div>
            </li>
          ))}
        </ol>
      </div>
      {workflow.signInHint ? <p className="small muted mk-hint">{workflow.signInHint}</p> : null}
    </section>
  );
}
