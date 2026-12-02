// One product area on /features (CR-01 task 54.3; CR1-R52.3, OD-U): what it does, what it does not do, the requirement its
// tests check, a demo link and, where one exists, its guide. Server component.
import type { FeatureCardView } from "../../src/views/marketing.ts";

export function FeatureCard({ feature }: { feature: FeatureCardView }) {
  const headingId = `mk-feature-${feature.id}-h`;
  return (
    <article id={feature.id} className="card pad-lg mk-feature" aria-labelledby={headingId}>
      <h3 id={headingId} className="mk-feature-title">
        {feature.title}
      </h3>
      <div className="mk-feature-does">
        {feature.does.map((s) => (
          <p key={s}>{s}</p>
        ))}
      </div>
      <p className="mk-feature-not">
        <strong>What it does not do.</strong> {feature.doesNot}
      </p>
      <p className="small muted mk-tested">
        Tested by <span className="mono">{feature.testedBy}</span>
      </p>
      <div className="flex-wrap mk-feature-links">
        <a className="btn line sm" href={feature.link.href}>
          {feature.link.text}
        </a>
        {feature.guide ? (
          <a className="mk-step-link" href={feature.guide.href}>
            {feature.guide.label}
          </a>
        ) : null}
      </div>
    </article>
  );
}
