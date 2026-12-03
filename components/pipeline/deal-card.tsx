// One deal card on the /pipeline board (CR1-R31.3, D2 "Kanban board"). Server-rendered; the data is dealCard in
// src/views/pipeline-board.ts. "Move to" is a disclosure of small POST forms, one per stage the stage rule allows, so a move
// works with the keyboard and without script; the drag and drop island (board-dnd.tsx) submits the same forms.
// Every text here is a React text node, never HTML.
import type { DealCardView } from "../../src/views/pipeline-board.ts";
import { Simulated, StatusBadge } from "../shell.tsx";

export function DealCard({ card, back, moved }: { card: DealCardView; back: string; moved: boolean }) {
  const classes = ["card", "lift", "deal-card", card.hidden ? "deal-card-protected" : null, moved ? "deal-card-moved" : null].filter(Boolean).join(" ");
  return (
    <li
      className={classes}
      data-deal-card=""
      data-deal-id={card.id}
      data-draggable={card.move ? "true" : undefined}
      data-move-action={card.move ? card.move.action : undefined}
    >
      <div className="deal-head">
        <h3 className="deal-name">{card.href ? <a href={card.href}>{card.title}</a> : card.title}</h3>
        {card.tag ? <span className={`pill ${card.tag.tint} deal-tag`}>{card.tag.label}</span> : null}
        {/* Shown by the drag and drop island only; keyboard users use "Move to". */}
        {card.move ? <span className="deal-grip" data-drag-handle="" aria-hidden="true" hidden /> : null}
      </div>
      {card.stageBadge ? (
        <p className="deal-stage">
          <span className="pill glass deal-stage-pill" data-stage-badge="">
            <span className="visually-hidden">Stage: </span>
            {card.stageBadge}
          </span>
        </p>
      ) : null}
      {card.protectedReason ? <p className="small deal-reason">{card.protectedReason}</p> : null}
      {card.context ? <p className="small muted deal-context">{card.context}</p> : null}
      <div className="deal-status">
        <StatusBadge kind={card.badge} detail={card.badgeDetail} />
        {card.amount ? <span className="mono deal-amount">{card.amount}</span> : null}
      </div>
      {card.evidence ? (
        <blockquote className="small deal-evidence">
          <span className="visually-hidden">Quote: </span>
          {card.evidence.quote}
          {card.evidence.simulated ? (
            <>
              {" "}
              <Simulated />
            </>
          ) : null}
        </blockquote>
      ) : null}
      {card.next ? (
        <p className="small deal-next">
          <strong>Next:</strong> {card.next.label}. {card.next.reason}
          {card.next.simulated ? (
            <>
              {" "}
              <Simulated />
            </>
          ) : null}
        </p>
      ) : null}
      <div className="deal-actions">
        {card.xrayHref ? (
          <a className="btn line sm" href={card.xrayHref}>
            Stitch X-ray<span className="visually-hidden"> for {card.title}</span>
          </a>
        ) : null}
        {card.move ? (
          <details className="deal-move">
            <summary className="btn primary sm">
              Move to …<span className="visually-hidden"> ({card.title})</span>
            </summary>
            <ul className="deal-move-menu">
              {card.move.targets.map((t) => (
                <li key={t.stage}>
                  <form method="post" action={card.move?.action} data-move-to={t.stage}>
                    <input type="hidden" name="to" value={t.stage} />
                    <input type="hidden" name="back" value={back} />
                    <button type="submit" className="btn line sm">
                      {t.label}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {card.inspect ? (
          <a className="btn line sm" href={card.inspect.href}>
            {card.inspect.label}
            <span className="visually-hidden"> for {card.title}</span>
          </a>
        ) : null}
      </div>
    </li>
  );
}
