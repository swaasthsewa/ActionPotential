"use client";
// The Stitch_Board island on /people/[id] (CR-01 task 25.2: CR1-R33.2 to CR1-R33.4, CR1-R33.6, CR1-R35.2, AC-R34.13;
// Addendum 15.14 D3 "Stitch network"). The server renders it with the first fact already traced, so without script the page
// shows a source line, the sources and every fact. With script, pointerenter, focus and click on a fact (or a click on a
// source) make it active: the source node lights, its vein turns active and its pulse fires, the status sentence changes, the
// Source line box shows the exact words, and the card X-ray's reticle moves to the fact's region.
// Motion is CSS only, through styles/motion.css (.vein-path, .vein-pulse.firing, the #ap-arrow marker at off). A trace fires a
// bounded number of times and stops (well under 5 s, WCAG 2.2.2); the off level and reduced motion show no pulse at all and an
// arrow on the active paths instead. Colours are classes, so a theme change needs no re-render. The SVG is aria-hidden: the
// status sentence and the Source line box say the same in words.
import { useEffect, useState } from "react";
import { AXON_PATH, HUB, SYNAPSE, SYNAPSE_LABEL, VIEWBOX } from "../../src/views/stitch-geometry.ts";
import type { AuditLensView, Lens, StitchFactView, StitchView } from "../../src/views/stitch.ts";
import { traceSentence } from "../../src/views/stitch-trace.ts";
import { CardXray, type CardXrayProps } from "../cards/card-xray.tsx";
import { Simulated } from "../shell.tsx";

interface Fire {
  source: string | null;
  axon: boolean;
  nonce: number;
}

export function StitchBoard({ view, lens, audit, xray }: { view: StitchView; lens: Lens; audit: AuditLensView | null; xray: Omit<CardXrayProps, "activeField"> | null }) {
  const [factId, setFactId] = useState<string | null>(view.initialFactId);
  const [sourceId, setSourceId] = useState<string | null>(view.facts.find((f) => f.id === view.initialFactId)?.sourceId ?? null);
  const [fire, setFire] = useState<Fire>({ source: null, axon: false, nonce: 0 });
  const fact: StitchFactView | null = view.facts.find((f) => f.id === factId) ?? null;

  const trace = (source: string | null) => setFire((p) => ({ source, axon: view.gate.open, nonce: p.nonce + 1 }));
  // The first trace runs once the page is interactive, so the board shows how it works; it ends by itself.
  useEffect(() => {
    // Runs once on mount: the view does not change without a new page load.
    if (view.initialFactId) trace(view.facts.find((f) => f.id === view.initialFactId)?.sourceId ?? null);
  }, []);

  const activate = (f: StitchFactView) => {
    if (f.id === factId && fire.source === f.sourceId) return;
    setFactId(f.id);
    setSourceId(f.sourceId);
    trace(f.sourceId);
  };
  const pickSource = (id: string) => {
    const first = view.facts.find((f) => f.sourceId === id) ?? null;
    setFactId(first?.id ?? null);
    setSourceId(id);
    trace(id);
  };
  const sentence = traceSentence(view, factId, factId ? null : sourceId);

  return (
    <>
      <section id="stitch" className="card pad-lg seam-card stitch" aria-labelledby="stitch-h">
        <div className="stitch-head">
          <div className="stitch-title">
            <span className="kicker">Axon and vein evidence view</span>
            <h2 id="stitch-h">Click or hover any fact to trace it back to its source</h2>
          </div>
          <p className={`pill ${fact ? "glass" : "plum"} stitch-status`} role="status" aria-live="polite">
            {sentence}
          </p>
        </div>

        <div className="stitch-grid">
          <div className="stitch-sources">
            <h3 className="visually-hidden">Sources</h3>
            {view.emptySources ? <p className="small muted">{view.emptySources}</p> : null}
            <ul>
              {view.sources.map((s) => (
                <li key={s.id}>
                  <button type="button" className={sourceId === s.id ? "source-node seam-card active" : "source-node seam-card"} aria-pressed={sourceId === s.id} onClick={() => pickSource(s.id)}>
                    <span className="source-kind">{s.kindLabel}</span>
                    <span className="source-label">{s.label}</span>
                    <span className="source-raw">{s.rawLine}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="stitch-centre">
            <svg className="stitch-svg" viewBox={`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`} aria-hidden="true" focusable="false">
              <defs>
                <marker id="ap-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                  <path className="vein-arrow" d="M 0 0 L 10 5 L 0 10 z" />
                </marker>
              </defs>
              {view.sources.map((s) => (
                <g key={s.id}>
                  <path className={sourceId === s.id ? "vein-path active" : "vein-path"} d={s.vein.d} />
                  <path
                    key={`${s.id}:${fire.nonce}`}
                    className={fire.source === s.id ? "vein-pulse firing" : "vein-pulse"}
                    d={s.vein.d}
                    onAnimationEnd={() => setFire((p) => (p.source === s.id ? { ...p, source: null } : p))}
                  />
                </g>
              ))}
              <path className={view.gate.open ? "vein-path axon active" : "vein-path axon axon-blocked"} d={AXON_PATH} />
              {view.gate.open ? (
                <path
                  key={`axon:${fire.nonce}`}
                  className={fire.axon ? "vein-pulse axon-pulse firing" : "vein-pulse axon-pulse"}
                  d={AXON_PATH}
                  onAnimationEnd={() => setFire((p) => ({ ...p, axon: false }))}
                />
              ) : null}
              <circle className="stitch-hub" cx={HUB.cx} cy={HUB.cy} r={HUB.r} />
              <text className="stitch-initials" x={HUB.cx} y={HUB.cy + 5} textAnchor="middle">
                {view.initials}
              </text>
              <circle className={view.gate.open ? "syn-open" : "syn-blocked"} cx={SYNAPSE.cx} cy={SYNAPSE.cy} r={SYNAPSE.r} />
              <text className={view.gate.open ? "syn-label syn-label-open" : "syn-label syn-label-blocked"} x={SYNAPSE_LABEL.x} y={SYNAPSE_LABEL.y} textAnchor="middle">
                {view.gate.synapseLabel}
              </text>
            </svg>
            <p className="visually-hidden">{`${view.sources.length} sources joined into one person. ${view.gate.synapseLabel}.`}</p>

            <div className="card pad tint-bg2 stitch-facts">
              <h3>Confirmed facts and their sources</h3>
              {view.facts.length === 0 ? <p className="small muted">{view.idleTrace}</p> : null}
              <ul className="fact-list">
                {view.facts.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      className={factId === f.id ? "fact-pill active" : "fact-pill"}
                      aria-pressed={factId === f.id}
                      aria-controls="stitch-source-line"
                      onPointerEnter={() => activate(f)}
                      onFocus={() => activate(f)}
                      onClick={() => activate(f)}
                    >
                      <span className="fact-text">
                        <span className="fact-label">{f.label}:</span> {f.value}
                      </span>
                      <span className="fact-tags">
                        {f.simulated ? <Simulated /> : null}
                        <span className={`pill ${f.pillTone}`}>{f.pill}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div id="stitch-source-line" className="source-line-box">
                <p className="kicker">Source line</p>
                {fact ? (
                  <>
                    <p className="small muted">{fact.where}</p>
                    <blockquote className="source-quote">{fact.quote}</blockquote>
                    <p className="small muted">
                      {fact.confidence}. {fact.status}.
                    </p>
                  </>
                ) : (
                  <p className="small muted">Pick a fact to see the exact words it was read from.</p>
                )}
              </div>
            </div>
          </div>

          <div className="stitch-lens">
            {lens === "sales" ? <SalesPanel view={view} /> : <AuditPanel audit={audit} />}
            <MergeCard view={view} />
          </div>
        </div>
      </section>
      {xray ? <CardXray {...xray} activeField={fact?.cardField ?? null} /> : null}
    </>
  );
}

function SalesPanel({ view }: { view: StitchView }) {
  const blocked = view.revive.disabledReason;
  return (
    <div className={view.gate.open ? "card pad output-card" : "card pad output-card synapse-blocked"}>
      <h3 className="visually-hidden">Sales action lens</h3>
      <p>
        <span className={view.gate.open ? "pill leaf" : "pill coral"}>{view.gate.pill}</span>
      </p>
      <h3>Recommended action</h3>
      <p className="small muted">{view.recommended}</p>
      <div className="output-actions">
        {blocked ? (
          <>
            <button type="button" className="btn primary" disabled aria-describedby="revive-why">
              Prepare revival draft
            </button>
            <p id="revive-why" className="small">
              {blocked}.
            </p>
          </>
        ) : (
          <a className="btn primary" href={view.revive.href}>
            Prepare revival draft
          </a>
        )}
        {view.receiptHref ? (
          <a className="btn line sm" href={view.receiptHref}>
            View public receipt
          </a>
        ) : null}
      </div>
    </div>
  );
}

function AuditPanel({ audit }: { audit: AuditLensView | null }) {
  if (!audit) {
    return (
      <div className="card pad audit-card">
        <h3>DPDP audit lens</h3>
        <p className="small muted">The audit details could not be loaded right now. Nothing was changed.</p>
      </div>
    );
  }
  return (
    <div className="card pad audit-card">
      <h3>DPDP audit lens</h3>
      <dl className="audit-dl">
        {audit.rows.map((r) => (
          <div key={r.term} className="audit-row">
            <dt>{r.term}</dt>
            <dd>
              {r.detail} <span className="audit-ref">{r.refs}</span>
            </dd>
          </div>
        ))}
      </dl>
      <h4>Each value and what read it</h4>
      <ul className="audit-list">
        {audit.facts.map((f) => (
          <li key={`${f.label}|${f.value}`}>
            <strong>{f.label}</strong>: {f.provenance} {f.simulated ? <Simulated /> : null}
          </li>
        ))}
      </ul>
      <h4>Audit rows, newest first</h4>
      {audit.auditEmpty ? <p className="small muted">{audit.auditEmpty}</p> : null}
      <ul className="audit-list">
        {audit.audit.map((a, i) => (
          <li key={`${a.at}|${a.action}|${i}`}>
            <span className="mono">{a.at}</span> {a.action} ({a.actor})
          </li>
        ))}
      </ul>
      <p className="small muted">Personal values are masked in every audit row. AC-R33.9</p>
    </div>
  );
}

function MergeCard({ view }: { view: StitchView }) {
  return (
    <div id="merge-audit" className="card pad tint-bg2 merge-card">
      <h3>Merge audit</h3>
      {view.merges.length === 0 ? <p className="small muted">No merges: everything here came in as this one person.</p> : null}
      {view.merges.map((m) => (
        <div key={m.id} className="merge-item">
          <p className="small">
            {m.sentence}
            {m.value ? (
              <>
                {" "}
                <span className="mono merge-value">{m.value}</span>
              </>
            ) : null}
          </p>
          <p className="small muted">
            Joined with {m.joinedName}
            {m.at ? ` on ${m.at}` : ""}.
          </p>
          {m.undoBlocked ? (
            <p className="small">{m.undoBlocked}</p>
          ) : (
            <form method="post" action={`/api/people/${encodeURIComponent(view.personId)}/unstitch`}>
              <input type="hidden" name="mergeId" value={m.id} />
              <input type="hidden" name="back" value={`/people/${view.personId}`} />
              <button type="submit" className="btn line sm">
                Undo stitch / split source
              </button>
            </form>
          )}
        </div>
      ))}
      <p className="small muted">{view.mergeNote}</p>
    </div>
  );
}
