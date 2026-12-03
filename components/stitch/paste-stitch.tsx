"use client";
// The paste-and-stitch board on /demo (CR-02 W2-K5; CR2-R26.3, WIN-02). A client module only so its inline SVG renders in the
// server HTML (tests/unit/no-inline-style.test.ts); it has no state. The view comes from pasteBoardView (src/views/demo-paste.ts),
// imported for its type only, so the browser bundle carries none of the server code. The SVG draws one vein per source of
// the person the paste joined, meeting at the person's hub, then an axon to the draft card once a reply is drafted. The veins draw in, the hub appears and the draft rises
// with CSS animations in styles/pages/demo.css; each runs once. At the off motion level (and under reduced motion with no
// level chosen) styles/motion.css switches every animation off, so the end state is what renders. The SVG is aria-hidden:
// the sentence, the source list and the draft link say the same in words.
import type { PasteBoardView } from "../../src/views/demo-paste.ts";
import { PasteRefresh } from "./paste-refresh.tsx";

const KIND_WORDS: Record<string, string> = { card: "Card", whatsapp: "Chat", mail: "Mail", booth_receipt: "Booth" };

export function PasteStitch({ view }: { view: PasteBoardView }) {
  const joined = view.stage === "joined" || view.stage === "drafted";
  return (
    <div className="demo-stitch" data-stage={view.stage}>
      <p className="demo-stitch-sentence" role="status">
        {view.sentence}
      </p>
      {view.refresh ? (
        <>
          <PasteRefresh seconds={view.refreshSeconds} />
          <noscript>
            <meta httpEquiv="refresh" content={String(view.refreshSeconds)} />
          </noscript>
        </>
      ) : null}
      {joined && view.person ? (
        <>
          <svg className="demo-stitch-svg" viewBox="0 0 460 150" aria-hidden="true" focusable="false">
            {view.sources.map((s, i) => (
              <g key={s.key} className={`demo-stitch-source demo-stitch-n${i + 1}`}>
                <path className="demo-stitch-vein" d={s.vein.d} pathLength={100} />
                <circle className="demo-stitch-node" cx={10} cy={s.vein.y} r={7} />
                <text className="demo-stitch-kind" x={22} y={s.vein.y - 9}>
                  {KIND_WORDS[s.kind] ?? "Source"}
                </text>
              </g>
            ))}
            <g className="demo-stitch-hub-group">
              <circle className="demo-stitch-hub" cx={view.hub.cx} cy={view.hub.cy} r={view.hub.r} />
              <text className="demo-stitch-initials" x={view.hub.cx} y={view.hub.cy + 5} textAnchor="middle">
                {view.person.initials}
              </text>
            </g>
            {view.draft ? (
              <g className="demo-stitch-draft-group">
                <path className="demo-stitch-axon" d={view.axon} pathLength={100} />
                <rect className="demo-stitch-draft" x={372} y={55} width={80} height={40} rx={8} />
                <text className="demo-stitch-draft-text" x={412} y={80} textAnchor="middle">
                  Draft
                </text>
              </g>
            ) : null}
          </svg>
          <div className="demo-stitch-words">
            <h3 className="demo-stitch-h">Sources joined</h3>
            <ul className="demo-stitch-sources">
              {view.sources.map((s) => (
                <li key={s.key}>{s.label}</li>
              ))}
            </ul>
            <p>
              <a href={view.person.href}>Open {view.person.name}</a>
            </p>
            {view.draft ? (
              <p className="demo-stitch-draft-line">
                <a href={view.draft.href}>{view.draft.label}</a>
              </p>
            ) : null}
          </div>
        </>
      ) : null}
      {view.stage === "question" || view.stage === "stopped" ? (
        <p>
          <a href={view.importHref}>Open the import</a>
        </p>
      ) : null}
      {view.stage === "nobody" ? (
        <p>
          <a href="/review">Open the Review queue</a>
        </p>
      ) : null}
    </div>
  );
}
