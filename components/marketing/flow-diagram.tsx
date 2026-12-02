"use client";
// A workflow's step diagram on /how-it-works (CR-01 task 54.2; CR1-R52.2, CR1-R23). A static SVG of numbered circles joined by
// seam lines, laid out by flowLayout (src/views/marketing.ts). Colours come from tokens through the classes in
// styles/pages/marketing.css, Kiroween stitches the seams, and nothing in it moves, so it is the same at every motion level.
// A client module with no hooks, still in the server HTML: React streams a late child of an <svg> drawn by a server component
// inside an inline-styled `<svg style="display:none">`, which the CSP refuses (tests/unit/no-inline-style.test.ts).
import { flowLayout, type WorkflowTone } from "../../src/views/marketing.ts";

export function FlowDiagram({ id, labels, tone, label }: { id: string; labels: readonly string[]; tone: WorkflowTone; label: string }) {
  const layout = flowLayout(labels);
  const titleId = `${id}-diagram-title`;
  return (
    <figure className={`mk-flow mk-tone-${tone}`}>
      <svg viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-labelledby={titleId} focusable="false">
        <title id={titleId}>{label}</title>
        {layout.seams.map((d, i) => (
          <path key={`seam-${i}`} className="mk-flow-seam" d={d} />
        ))}
        {layout.nodes.map((n) => (
          <g key={n.n} className="mk-flow-node">
            <circle cx={n.x} cy={n.y} r={layout.radius} />
            <text className="mk-flow-n" x={n.x} y={n.y} dy="0.35em" textAnchor="middle">
              {n.n}
            </text>
            <text className="mk-flow-label" x={n.x} y={n.y + layout.radius + 20} textAnchor="middle">
              {n.label}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
