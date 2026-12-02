"use client";
// The silence seismograph (CR-01 task 28.1; CR1-R36.2, page spec D4). Server-rendered SVG from the pure model in
// src/views/seismograph.ts: a dashed baseline, the activity line, the resurrection arc as an active vein with its pulse, the sun
// quote marker, "n days quiet" and the spark dot "A respectful way back in". The SVG is role="img" with the model's text label,
// so the drawing's words are not read twice. Motion is in styles/motion.css: at off the pulse is hidden and the arc ends in the
// page's arrow marker (ArrowMarkerDefs), and every animation stops. A client module (no hooks, still in the server HTML) so the
// SVG's children are made during the HTML render: React streams a late child of an <svg> drawn by a server component inside an
// inline-styled `<svg style="display:none">`, which the CSP refuses (tests/unit/no-inline-style.test.ts).
import type { SeismographModel } from "../../src/views/seismograph.ts";
import { ARROW_MARKER_ID } from "../../src/platform/theme/motion.ts";

/**
 * The one arrow `<marker>` of the page, drawn once so that several seismographs do not repeat its id. url(#ap-arrow) resolves
 * across the document, so every active vein on the page can use it.
 */
export function ArrowMarkerDefs() {
  return (
    <svg className="ap-defs" aria-hidden="true" focusable="false" width="0" height="0">
      <defs>
        <marker id={ARROW_MARKER_ID} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path className="vein-arrow" d="M 0 0 L 10 5 L 0 10 z" />
        </marker>
      </defs>
    </svg>
  );
}

export function Seismograph({ model }: { model: SeismographModel }) {
  const m = model;
  return (
    <figure className="seismograph">
      <svg className="seismograph-svg" viewBox={m.viewBox} role="img" aria-label={m.label} focusable="false">
        <line className="seismo-baseline" x1={8} y1={m.baselineY} x2={m.width - 8} y2={m.baselineY} />
        <polyline className="seismo-activity" points={m.points} />
        <path className="vein-path active" d={m.arc} />
        <path className="vein-pulse firing" d={m.arc} />
        {m.quote ? (
          <g className="seismo-quote">
            <circle className="seismo-sun" cx={m.quote.x} cy={m.quote.y} r={5} />
            <text className="seismo-quote-label" x={m.quote.labelX} y={m.quote.labelY} textAnchor="middle">
              {m.quote.label}
            </text>
          </g>
        ) : null}
        {m.quiet ? (
          <text className="seismo-quiet" x={m.quiet.x} y={m.quiet.y} textAnchor="middle">
            {m.quiet.text}
          </text>
        ) : null}
        <circle className="seismo-spark" cx={m.spark.x} cy={m.spark.y} r={m.spark.r} />
        <text className="seismo-spark-label" x={m.spark.labelX} y={m.spark.labelY} textAnchor="end">
          {m.spark.label}
        </text>
      </svg>
      {/* On a narrow screen the drawing is small, so its words are written out too; the SVG's label already says them. */}
      <figcaption className="seismograph-caption small muted" aria-hidden="true">
        {m.label}
      </figcaption>
    </figure>
  );
}
