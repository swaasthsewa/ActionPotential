"use client";
// The Tamper_Lab island (CR-01 task 32.1; CR1-R39.1 to CR1-R39.5, CR1-R40.1, CR1-P6, CR1-P8, AC-R13.5, page spec D5 "Ledger and tamper
// lab"). `/consent` renders it with the workspace's exported copy and `/api/consent/verify`; `/trust` with the sample ledger and
// `/api/trust/verify`. The model is src/views/tamper-lab.ts (pure); this file only holds state, the sweep timer and the fetch.
// The copy lives in memory: an edit makes a new copy from the clean one, and the server answers whether it verifies. The stored
// ledger is never written. Every value is a React text node, never HTML. The sweep step is read from the --sweep-step custom
// property (140 ms at full, 220 ms at calm, 0 at off and under reduced motion), so at off the answer shows at once.
import { useMemo, useRef, useState } from "react";
import type { LedgerExport } from "../../src/modules/consent/verifier/index.ts";
import { SWEEP_STEP_VAR, sweepStepMs } from "../../src/platform/theme/motion.ts";
import {
  CLEAN_EDITS,
  LAB_TRACK_LIMIT,
  NETWORK_ANSWER,
  applyEdits,
  bannerView,
  blockLooks,
  chainBlocks,
  firstBrokenIndex,
  labTargets,
  purposeOptions,
  readAnswer,
  type LabAnswer,
  type LabEdits,
} from "../../src/views/tamper-lab.ts";

export interface TamperLabProps {
  /** The clean exported copy, receipts carrying their signed fields (withReceiptFields). */
  copy: LedgerExport;
  /** The server's answer for the clean copy, computed when the page was rendered. */
  initial: LabAnswer;
  labels: Readonly<Record<string, string>>;
  endpoint: "/api/consent/verify" | "/api/trust/verify";
  headingLevel: 1 | 2;
  intro: string;
  /** The line under the banner about what is stored and what is only a copy. */
  note: string;
  idPrefix: string;
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

async function post(endpoint: string, copy: LedgerExport): Promise<LabAnswer> {
  try {
    const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(copy) });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return readAnswer(res.status, body);
  } catch {
    return NETWORK_ANSWER;
  }
}

export function TamperLab({ copy: clean, initial, labels, endpoint, headingLevel, intro, note, idPrefix }: TamperLabProps) {
  const targets = useMemo(() => labTargets(clean), [clean]);
  const options = useMemo(() => purposeOptions(targets, labels), [targets, labels]);
  const [edits, setEdits] = useState<LabEdits>(CLEAN_EDITS);
  const [answer, setAnswer] = useState<LabAnswer | null>(initial);
  const [checking, setChecking] = useState(false);
  const [scanning, setScanning] = useState(-1);
  const run = useRef(0);

  const copy = useMemo(() => applyEdits(clean, edits, targets), [clean, edits, targets]);
  const { blocks, hidden } = useMemo(() => chainBlocks(copy, clean, labels), [copy, clean, labels]);
  const looks = blockLooks(blocks, answer, checking);
  const banner = bannerView(answer, checking, copy);

  async function verify(next: LabEdits) {
    const id = ++run.current;
    const posted = applyEdits(clean, next, targets);
    const track = chainBlocks(posted, clean, labels).blocks;
    setChecking(true);
    setScanning(-1);
    const step = sweepStepMs(getComputedStyle(document.documentElement).getPropertyValue(SWEEP_STEP_VAR));
    const got: { answer: LabAnswer | null } = { answer: null };
    const pending = post(endpoint, posted).then((a) => (got.answer = a));
    if (step > 0) {
      for (let i = 0; i < track.length; i++) {
        if (run.current !== id) return;
        // Once the answer is in, the sweep stops on the first broken block.
        const stopAt = got.answer ? firstBrokenIndex(track, got.answer) : -1;
        if (stopAt !== -1 && i > stopAt) break;
        setScanning(i);
        await sleep(step);
      }
    }
    const a = await pending;
    if (run.current !== id) return;
    setScanning(-1);
    setAnswer(a);
    setChecking(false);
  }

  const change = (next: LabEdits) => {
    setEdits(next);
    void verify(next);
  };

  const H = headingLevel === 1 ? "h1" : "h2";
  const Sub = headingLevel === 1 ? "h2" : "h3";
  const selectId = `${idPrefix}-purpose`;
  const deleteLabel = targets.deleteSeq === null ? "Delete an event from the copy" : `Delete seq #${targets.deleteSeq} from the copy (checkpoint check)`;
  const putBackLabel = targets.deleteSeq === null ? "Put the event back" : `Put seq #${targets.deleteSeq} back in the copy`;

  return (
    <section className="card pad-lg tamper-lab" aria-labelledby={`${idPrefix}-title`}>
      <header className="lab-head">
        <div className="lab-title">
          <p className="kicker">Append-only consent ledger and public verifier</p>
          <H id={`${idPrefix}-title`}>Hash-chain tamper lab</H>
          <p className="lab-intro">{intro}</p>
        </div>
        <div className="lab-head-buttons">
          <button type="button" className="btn primary" onClick={() => void verify(edits)}>
            Verify exported copy
          </button>
          <button type="button" className="btn line" onClick={() => change(CLEAN_EDITS)}>
            Reset clean copy
          </button>
        </div>
      </header>

      <div className={`card pad lab-banner tint-${banner.tone === "coral" ? "coral" : banner.tone === "leaf" ? "leaf" : "plum"}`} role="status" aria-live="polite" aria-label="Tamper lab result">
        <p className="lab-banner-title">{banner.title}</p>
        <p className="lab-banner-reason">{banner.reason}</p>
        <p className="small lab-banner-note">{note}</p>
      </div>

      <ol className="chain-track" aria-label="Chain track of the exported copy">
        {blocks.map((b, i) => (
          <li
            key={b.key}
            className={`card pad chain-block${b.kind === "checkpoint" ? " chain-checkpoint" : ""}${scanning === i ? " scanning" : ""}${looks[i]?.broken ? " broken" : ""}`}
            data-seq={b.seq}
            data-kind={b.kind}
          >
            <div className="chain-top">
              <span className="chain-seq">{b.title}</span>
              <span className={`pill ${looks[i]?.pill.tone ?? "plum"}`}>{looks[i]?.pill.text ?? "Not checked"}</span>
            </div>
            <p className="chain-action">{b.action}</p>
            <p className="chain-purpose">
              {b.purpose}
              {b.edited ? <span className="pill coral chain-edited">Changed in this copy</span> : null}
            </p>
            <dl className="chain-hashes">
              {b.prevHash !== null ? (
                <>
                  <dt>Previous</dt>
                  <dd className="mono">{b.prevHash}</dd>
                </>
              ) : null}
              <dt>{b.kind === "checkpoint" ? "Head hash" : "Hash"}</dt>
              <dd className="mono">{b.hash}</dd>
            </dl>
            {b.note ? <p className="small muted chain-note">{b.note}</p> : null}
          </li>
        ))}
      </ol>
      {blocks.length === 0 ? <p className="muted">The copy has no consent events yet, so there is nothing to change.</p> : null}
      {hidden > 0 ? (
        <p className="small muted">
          The track shows the oldest {LAB_TRACK_LIMIT} of {copy.events.length} events. The check covers all of them.
        </p>
      ) : null}

      <section className="card pad tint-bg2 lab-controls" aria-labelledby={`${idPrefix}-controls`}>
        <div className="lab-controls-head">
          <Sub id={`${idPrefix}-controls`}>Change the exported copy</Sub>
          <span className="pill plum">The stored ledger is never edited</span>
        </div>
        <div className="lab-controls-row">
          <div className="field lab-field">
            <label htmlFor={selectId}>{targets.purposeSeq === null ? "Purpose of an event in the copy" : `Purpose recorded for seq #${targets.purposeSeq} in the copy`}</label>
            <select
              id={selectId}
              value={edits.purpose ?? targets.signedPurpose ?? ""}
              disabled={options.length === 0}
              onChange={(e) => {
                const v = e.currentTarget.value;
                change({ ...edits, purpose: v === targets.signedPurpose ? null : v });
              }}
            >
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="lab-buttons">
            <button type="button" className="btn line" disabled={targets.deleteSeq === null} onClick={() => change({ ...edits, deleted: !edits.deleted })}>
              {edits.deleted ? putBackLabel : deleteLabel}
            </button>
            <button type="button" className="btn line" onClick={() => change(CLEAN_EDITS)}>
              Reset clean copy
            </button>
          </div>
        </div>
        <p className="small muted">Each change is checked again by the server. Only this page&apos;s copy changes.</p>
      </section>
      <noscript>
        <p className="small">The tamper controls need JavaScript. The chain track shows the copy as it was exported and checked.</p>
      </noscript>
    </section>
  );
}
