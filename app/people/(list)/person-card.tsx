// One Person on the pipeline and people pages. UNVERIFIED under Next.js. The data comes from personCard in src/views/people.ts.
import type { PersonCardView } from "../../../src/views/people.ts";
import { Simulated, StatusBadge } from "../../../components/shell.tsx";

export function PersonCard({ card }: { card: PersonCardView }) {
  return (
    <li className="app-card">
      <h3>{card.href ? <a href={card.href}>{card.name}</a> : card.name}</h3>
      {card.organisation ? <p>{card.organisation}</p> : null}
      <p>Stage: {card.stageLabel}</p>
      {card.lastInteraction ? <p>Last contact: {card.lastInteraction}</p> : null}
      <p>
        Next: {card.nextAction.label}. {card.nextAction.reason}
        {card.nextAction.due ? ` (due ${card.nextAction.due})` : ""} {card.nextAction.simulated ? <Simulated /> : null}
      </p>
      <p className="app-status">
        <StatusBadge kind={card.consentBadge} />
      </p>
    </li>
  );
}
