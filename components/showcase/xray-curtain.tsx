"use client";
// The X-ray curtain island on the public showcase (CR-01 task 37.4; CR1-R27.1 to CR1-R27.4, Addendum 15.14 D1 "X-ray curtain").
// The raw-input panel (plum) lies over the stitched card and is clipped at --xray, the split. A spark divider and a 46 px
// handle mark the split. The handle is a role="slider": arrow keys move it in 5% steps, Page Up and Page Down in 20%, Home and
// End jump to 25% and 85%, and a pointer drags it with pointer capture. The labelled range input moves the same split. The
// split is written to --xray on the curtain through the CSSOM (style.setProperty), never through a style attribute.
// At the off motion level and below 640 px (CR-02 W1-K2; CR2-R17.2, CR1-R27.3), styles/pages/showcase-islands.css hides the
// handle and the divider, and the range input replaces them: it stays visible with its label and hint, full width and 44 px
// high, and the keyboard (arrows, Home, End, Page Up, Page Down) or a finger moves the split. Every value from the sample is a
// React text node (CR1-P6). The words are built in src/views/curtain.ts.
// Every page show starts at 52% (CR2-R17.3, W6-02): the range input has autocomplete off, so a browser does not restore an
// old value into it on reload or Back, and a page restored from the back-forward cache (which keeps the dragged split and
// the focus) puts the split back and drops focus from the handle or the range, so a later Page Down scrolls the page.
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import type { CurtainSample } from "./types.ts";
import {
  clampSplit,
  curtainView,
  keySplit,
  revealSplit,
  splitCss,
  splitFromPointer,
  splitNow,
  splitText,
  SPLIT_MAX,
  SPLIT_MIN,
  SPLIT_START,
  SPLIT_VAR,
  type CurtainView,
} from "../../src/views/curtain.ts";
import { RANGE_HINT, RANGE_LABEL } from "../../src/views/showcase-curtain.ts";
import { Simulated } from "../shell.tsx";
import "../../styles/pages/showcase-islands.css";

/** The raw side: the WhatsApp lines, the card text and the skipped senders, as they came in. */
const BeforePanel = memo(function BeforePanel({ before }: { before: CurtainView["before"] }) {
  return (
    <div className="curtain-layer curtain-before">
      <div className="curtain-tags">
        <span className="pill solid">{before.rawPill}</span>
        <span className="curtain-noise">{before.noise}</span>
      </div>
      <div className="curtain-raw-grid">
        <div className="curtain-raw-col">
          <h3 className="curtain-sub">{before.chatTitle}</h3>
          <ol className="curtain-bubbles">
            {before.chat.map((m) => (
              <li key={m.key} className="curtain-bubble">
                <span className="curtain-meta">
                  {m.at} · {m.author}
                </span>
                <span className="curtain-text">{m.text}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="curtain-raw-col">
          <h3 className="curtain-sub">{before.cardTitle}</h3>
          <p className="curtain-bubble curtain-card-text">
            {before.card.map((l) => (
              <span key={l.key} className="curtain-card-line">
                {l.text}
              </span>
            ))}
          </p>
          <h3 className="curtain-sub">{before.skippedTitle}</h3>
          <ul className="curtain-bubbles">
            {before.skipped.map((n) => (
              <li key={n.key} className="curtain-bubble curtain-skip">
                <span className="curtain-sender">{n.sender}</span>
                <span className="curtain-reason">{n.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
});

/** One fact with its highlighted value and the verbatim quote it came from. */
function FactRow({ label, fact, none }: { label: string; fact: { text: string; quote: string } | null; none: string }) {
  return (
    <div className="curtain-fact">
      <dt className="curtain-fact-label">{label}</dt>
      {fact ? (
        <dd className="curtain-fact-value">
          <mark className="curtain-hl">{fact.text}</mark>
          <q className="curtain-quote">{fact.quote}</q>
        </dd>
      ) : (
        <dd className="curtain-fact-value muted">{none}</dd>
      )}
    </div>
  );
}

/** The stitched side: one pipeline card with its evidence, its basis and the rules in force. */
const AfterPanel = memo(function AfterPanel({ after, onFocusInside }: { after: CurtainView["after"]; onFocusInside: (e: FocusEvent<HTMLDivElement>) => void }) {
  return (
    <div className="curtain-layer curtain-after" onFocus={onFocusInside}>
      <div className="curtain-after-col">
        <div className="curtain-tags">
          <span className="pill glass">{after.mergedPill}</span>
          {after.scorePill ? <span className="pill coral">{after.scorePill}</span> : null}
          {after.simulated ? <Simulated /> : null}
        </div>
        <div>
          <h3 className="curtain-name">{after.name}</h3>
          <p className="muted curtain-org">{after.organisation}</p>
        </div>
        {after.stalled ? <p className="curtain-stalled">{after.stalled}</p> : null}
        <div className="card pad tint-bg2 curtain-facts">
          <h4 className="visually-hidden">{after.factsTitle}</h4>
          <dl className="curtain-fact-list">
            <FactRow label={after.priceLabel} fact={after.price} none={after.noPrice} />
            <FactRow label={after.promiseLabel} fact={after.promise} none={after.noPromise} />
          </dl>
        </div>
      </div>
      <div className="curtain-after-col">
        <div className="card pad tint-leaf curtain-passport">
          <h4 className="curtain-card-title">{after.passportTitle}</h4>
          <p className="small curtain-basis">{after.basis}</p>
          <div className="curtain-actions">
            <a className="btn sm line" href={after.stitch.href}>
              {after.stitch.label}
            </a>
            <a className="btn sm primary" href={after.revive.href}>
              {after.revive.label}
            </a>
          </div>
        </div>
        <div className="card pad curtain-rules">
          <h4 className="curtain-card-title">{after.rulesTitle}</h4>
          <ul className="small muted curtain-rule-list">
            {after.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
});

export function XrayCurtain({ sample }: { sample: CurtainSample }) {
  const view = useMemo(() => curtainView(sample), [sample]);
  const ids = useId();
  const headingId = `${ids}-h`;
  const rangeId = `${ids}-range`;
  const hintId = `${ids}-range-hint`;
  const wrap = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(SPLIT_START);
  const [dragging, setDragging] = useState(false);
  const frame = useRef(0);
  const pendingX = useRef<number | null>(null);
  const splitRef = useRef(split);

  /** Moves the split: the CSS variable at once (no wait for a render), the slider's value with the next render. */
  const apply = useCallback((n: number) => {
    const next = clampSplit(n);
    wrap.current?.style.setProperty(SPLIT_VAR, splitCss(next));
    splitRef.current = next;
    setSplit(next);
  }, []);

  useEffect(() => {
    wrap.current?.style.setProperty(SPLIT_VAR, splitCss(splitRef.current));
    return () => {
      if (frame.current) window.cancelAnimationFrame(frame.current);
    };
  }, []);

  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && (focused === handle.current || focused.id === rangeId)) focused.blur();
      setDragging(false);
      apply(SPLIT_START);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [apply, rangeId]);

  const fromPointer = (clientX: number) => {
    const box = wrap.current?.getBoundingClientRect();
    const n = box ? splitFromPointer(clientX, box.left, box.width) : null;
    if (n !== null) apply(n);
  };

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // No text selection or native drag while the curtain moves; the handle takes focus so the arrow keys carry on from here.
    e.preventDefault();
    handle.current?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    fromPointer(e.clientX);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    // At most one update per frame, from the latest position.
    pendingX.current = e.clientX;
    if (frame.current) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = 0;
      if (pendingX.current !== null) fromPointer(pendingX.current);
      pendingX.current = null;
    });
  };
  const endDrag = (e: PointerEvent<HTMLElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = keySplit(splitRef.current, e.key);
    if (next === null) return;
    e.preventDefault();
    apply(next);
  };

  // Keyboard focus on a link under the raw panel moves the curtain back, so the focused link is never hidden (WCAG 2.4.11).
  const onFocusInside = useCallback(
    (e: FocusEvent<HTMLDivElement>) => {
      const box = wrap.current?.getBoundingClientRect();
      if (!box || !(box.width > 0) || !(e.target instanceof Element)) return;
      const left = ((e.target.getBoundingClientRect().left - box.left) / box.width) * 100;
      const next = revealSplit(splitRef.current, left);
      if (next !== splitRef.current) apply(next);
    },
    [apply],
  );

  const now = splitNow(split);
  const drag = { onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onLostPointerCapture: () => setDragging(false) };

  return (
    <section className="curtain-section" aria-labelledby={headingId}>
      <div className="curtain-head">
        <div className="curtain-title">
          <p className="kicker">Before and after X-ray slider</p>
          <h2 id={headingId}>Drag the curtain: noisy Hinglish exports to a verified pipeline card.</h2>
        </div>
        <div className="field curtain-range">
          <label htmlFor={rangeId}>{RANGE_LABEL}</label>
          <input
            id={rangeId}
            type="range"
            min={SPLIT_MIN}
            max={SPLIT_MAX}
            step={1}
            value={now}
            autoComplete="off"
            aria-valuetext={splitText(split)}
            aria-describedby={hintId}
            onChange={(e) => apply(Number(e.currentTarget.value))}
          />
          <p id={hintId} className="small muted curtain-range-hint">
            {RANGE_HINT}
          </p>
        </div>
      </div>

      <div ref={wrap} className={dragging ? "curtain-wrap dragging" : "curtain-wrap"}>
        <BeforePanel before={view.before} />
        <AfterPanel after={view.after} onFocusInside={onFocusInside} />
        <div className="curtain-divider" aria-hidden="true" {...drag} />
        <div
          ref={handle}
          className="curtain-handle"
          role="slider"
          tabIndex={0}
          aria-label="Drag to compare raw input and stitched output"
          aria-valuemin={SPLIT_MIN}
          aria-valuemax={SPLIT_MAX}
          aria-valuenow={now}
          aria-valuetext={splitText(split)}
          aria-orientation="horizontal"
          onKeyDown={onKeyDown}
          {...drag}
        >
          <span aria-hidden="true">↔</span>
        </div>
      </div>
    </section>
  );
}
