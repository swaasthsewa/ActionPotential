"use client";
// The zero-signup playground island on the public showcase (CR-01 task 37.5; CR1-R28.1 to CR1-R28.4, CR1-P6, OD-L = B,
// Addendum 15.14 D1 "Playground"). Three preset chips fill an editable snippet; "Extract facts and check consent" runs
// src/platform/simulators/playground-rules.ts in this browser and shows the person, one gate badge, the amount, the next step
// or promise and the gate outcome in an aria-live card. Nothing is sent and nothing is stored: there is no form to submit and
// no request in this module graph (tests/unit/playground-rules.test.ts checks). Every value is a React text node, never HTML.
// The server renders the first preset and its result, so the card reads the same before script loads.
import { useId, useState } from "react";
import type { PlaygroundPreset } from "./types.ts";
import { PLAYGROUND_MAX_CHARS, playgroundView, runPlayground, type PlaygroundResult } from "../../src/platform/simulators/playground-rules.ts";
import { Icon } from "../icons/icon.tsx";
import "../../styles/pages/showcase-islands.css";

export function Playground({ presets }: { presets: PlaygroundPreset[] }) {
  const ids = useId();
  const first = presets[0] ?? null;
  const [presetId, setPresetId] = useState<PlaygroundPreset["id"] | null>(first?.id ?? null);
  const [text, setText] = useState(first?.text ?? "");
  const [ran, setRan] = useState<{ text: string; result: PlaygroundResult }>(() => ({ text: first?.text ?? "", result: runPlayground(first?.text ?? "") }));
  const view = playgroundView(ran.result);
  const changed = text !== ran.text;

  const run = (t: string) => setRan({ text: t, result: runPlayground(t) });
  const choose = (p: PlaygroundPreset) => {
    setPresetId(p.id);
    setText(p.text);
    run(p.text);
  };

  return (
    <section className="card pad-lg seam-card playground" aria-labelledby={`${ids}-h`}>
      <div className="playground-head">
        <div>
          <p className="kicker">Zero-signup live playground</p>
          <h2 id={`${ids}-h`}>Test Indian trade-talk patterns and the Consent Gate rules</h2>
        </div>
        <span className="sim-tag">
          <Icon name="simulated" />
          <span>
            <em>Simulated</em> extractor · no network call
          </span>
        </span>
      </div>

      <div className="playground-chips" role="group" aria-label="Sample snippets">
        {presets.map((p) => (
          <button key={p.id} type="button" className="chip" aria-pressed={presetId === p.id && text === p.text} data-preset={p.id} onClick={() => choose(p)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid2 playground-grid">
        <div className="playground-input">
          <div className="field">
            <label htmlFor={`${ids}-text`}>Editable source snippet</label>
            <textarea
              id={`${ids}-text`}
              rows={7}
              maxLength={PLAYGROUND_MAX_CHARS}
              spellCheck={false}
              autoComplete="off"
              value={text}
              aria-describedby={`${ids}-note`}
              onChange={(e) => setText(e.currentTarget.value)}
            />
          </div>
          <div className="playground-run">
            <button type="button" className="btn primary sm" onClick={() => run(text)}>
              Extract facts and check consent
            </button>
            <p id={`${ids}-note`} className="small muted">
              {changed ? "The snippet changed. Run the check again to update the result." : "Runs in this browser. Nothing is sent or stored."}
            </p>
          </div>
        </div>

        <div className="card pad tint-bg2 playground-output" aria-live="polite" aria-atomic="true" data-gate={ran.result.gate}>
          <div className="playground-who">
            <strong className="playground-person">{view.person}</strong>
            <span className={`pill ${view.badge.tone} playground-badge`}>{view.badge.label}</span>
          </div>
          <dl className="playground-rows">
            <div className="playground-row">
              <dt>Extracted amount</dt>
              <dd>{view.amountFound ? <mark className="playground-hl">{view.amount}</mark> : view.amount}</dd>
            </div>
            <div className="playground-row">
              <dt>Tracked next step or promise</dt>
              <dd>{view.next}</dd>
            </div>
            <div className="playground-row">
              <dt>Consent Gate outcome</dt>
              <dd>{view.outcome}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}
