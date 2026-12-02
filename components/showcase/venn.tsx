"use client";
// The parallax Venn island on the public showcase (CR-01 task 37.3; CR1-R26.1 to CR1-R26.3, Addendum 15.14 D1 "Hero, right
// column"). Three circles sit on the back, middle and front parallax layers (styles/motion.css moves them from --px and --py
// at full motion, 640 px and wider; calm, off and small screens keep them still). The Gate and the core node sit on the front
// layer. Every circle and node is a focusable button: Enter, Space or a click fills the inspector card, an aria-live region,
// with that region's title and description. The words come from src/views/venn.ts; the counts come from the page.
// The server renders the core region already chosen, so the card reads the same without script.
import { Fragment, useState, type KeyboardEvent } from "react";
import type { VennCounts, VennRegionId } from "./types.ts";
import { activatesRegion, VENN_CIRCLES, VENN_CORE, VENN_CORE_NOTE, VENN_GATE, VENN_START, VENN_VIEWBOX, vennRegions } from "../../src/views/venn.ts";
import "../../styles/pages/showcase-islands.css";

export function Venn({ counts }: { counts: VennCounts }) {
  const [active, setActive] = useState<VennRegionId>(VENN_START);
  const regions = vennRegions(counts);
  const current = regions[active];

  /** Props that make an SVG group behave as a button with a name (CR1-R26.2). */
  const button = (id: VennRegionId) => ({
    role: "button",
    tabIndex: 0,
    "aria-label": regions[id].label,
    "aria-pressed": active === id,
    "aria-controls": "venn-inspector",
    "data-region": id,
    onClick: () => setActive(id),
    onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
      if (!activatesRegion(e.key)) return;
      // Space would scroll the page, and Enter repeats while held; a native button ignores both.
      e.preventDefault();
      if (!e.repeat) setActive(id);
    },
  });

  return (
    <section id="venn-stage" className="venn-box parallax-stage" aria-labelledby="venn-kicker">
      <div className="venn-head">
        <p id="venn-kicker" className="kicker venn-kicker">
          Interactive Venn · Move pointer or click regions
        </p>
        <div className="venn-tags">
          {counts.sample ? <span className="sim-tag">Sample data</span> : null}
          <span className="pill plum venn-pill" data-active={active}>
            <span className="visually-hidden">Showing: </span>
            {current.pill}
          </span>
        </div>
      </div>

      <svg
        className="venn-svg"
        viewBox={`0 0 ${VENN_VIEWBOX.width} ${VENN_VIEWBOX.height}`}
        role="group"
        aria-label="Venn of conversation memory, grounded evidence and signed consent. Choose a region to read about it."
      >
        {VENN_CIRCLES.map((c) => (
          <g key={c.id} className={`${c.layer} venn-layer`}>
            <g className={`venn-hit venn-ring-hit venn-${c.id}`} {...button(c.id)}>
              <circle className="venn-ring" cx={c.cx} cy={c.cy} r={c.r} />
              <circle className="venn-focus" cx={c.cx} cy={c.cy} r={c.r + 5} />
              {/* One text with a line per tspan, and a space between the lines, so the visible words read "Conversation
                  Memory" (not "ConversationMemory") and the button's name contains them (WCAG 2.5.3, label in name). */}
              <text className="venn-label" textAnchor={c.anchor}>
                {c.labels.map((l, i) => (
                  <Fragment key={l.text}>
                    {i > 0 ? " " : null}
                    <tspan x={l.x} y={l.y}>
                      {l.text}
                    </tspan>
                  </Fragment>
                ))}
              </text>
            </g>
            {c.id === "consent" ? (
              <>
                <g className="venn-hit venn-node venn-gate" {...button("gate")}>
                  <circle className="venn-node-body" cx={VENN_GATE.cx} cy={VENN_GATE.cy} r={VENN_GATE.r} />
                  <circle className="venn-focus" cx={VENN_GATE.cx} cy={VENN_GATE.cy} r={VENN_GATE.r + 5} />
                  <text className="venn-gate-text" x={VENN_GATE.cx} y={VENN_GATE.labelY} textAnchor="middle">
                    Gate
                  </text>
                </g>
                <g className="venn-hit venn-node venn-core" {...button("core")}>
                  <circle className="venn-node-body" cx={VENN_CORE.cx} cy={VENN_CORE.cy} r={VENN_CORE.r} />
                  <circle className="venn-focus" cx={VENN_CORE.cx} cy={VENN_CORE.cy} r={VENN_CORE.r + 5} />
                  <text className="venn-core-count" x={VENN_CORE.cx} y={VENN_CORE.countY} textAnchor="middle">
                    {regions.core.title}
                  </text>{" "}
                  <text className="venn-core-note" x={VENN_CORE.cx} y={VENN_CORE.noteY} textAnchor="middle">
                    {VENN_CORE_NOTE}
                  </text>
                </g>
              </>
            ) : null}
          </g>
        ))}
      </svg>

      <div id="venn-inspector" className="card pad venn-inspector" aria-live="polite" aria-atomic="true">
        <strong className="venn-inspector-title">{current.title}</strong>
        <p className="small muted">{current.description}</p>
      </div>
    </section>
  );
}
