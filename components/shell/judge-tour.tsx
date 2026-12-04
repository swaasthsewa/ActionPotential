"use client";
// The Judge_Tour panel (CR-01 task 38.1; CR1-R24.1 to CR1-R24.4, Addendum 15.5, 15.6 and 16.12). A client island that
// app/layout.tsx renders only on showcase pages for a visitor and on every page of a demo copy (chrome-model.ts
// showsJudgeTour), never in a real workspace. Bottom right, min(330px, 92vw) wide: a plum header button with aria-expanded,
// and a body of 9 label rows (each 44 px, a checkbox and a link) that scrolls inside 300 px. The current page's step is
// highlighted; ticks and the open state are kept in localStorage under `ap-judge-tour`.
// A visitor's step that needs a demo copy posts a one-click owner sign-in with `next` (the demo route reuses a live copy); with
// a modifier key, or without script, the link opens the persona page with `next` instead. The panel folds to its header while
// the legal strip is on screen, so it never covers the strip; the toast moves above it (styles/judge-tour.css).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  EMPTY_PROGRESS,
  JUDGE_TOUR_KEY,
  JUDGE_TOUR_STEPS,
  TOUR_WIDE_QUERY,
  compactTour,
  currentStep,
  parseProgress,
  serializeProgress,
  setStepDone,
  startsOpen,
  stepLink,
  stepTextParts,
  titleParts,
  visitorNote,
  type TourMode,
  type TourProgress,
} from "../../src/platform/judge-tour.ts";
import { tourStartsOpen } from "./chrome-model.ts";
import "../../styles/judge-tour.css";
import { TimeTravelPills } from "../showcase/time-travel.tsx";

function readProgress(): TourProgress {
  try {
    return parseProgress(window.localStorage.getItem(JUDGE_TOUR_KEY));
  } catch {
    // Storage can be blocked (private windows, strict settings); the tour still works for this page.
    return { ...EMPTY_PROGRESS, done: [] };
  }
}

function writeProgress(p: TourProgress): void {
  try {
    window.localStorage.setItem(JUDGE_TOUR_KEY, serializeProgress(p));
  } catch {
    // As above: without storage the ticks last until the page is left.
  }
}

/** `mayOpen` (W5-03, CR2-R32.7): this page is /demo or Today, where the panel may start open; elsewhere it starts folded. */
export function JudgeTour({ mode, mayOpen }: { mode: TourMode; mayOpen: boolean }) {
  const ids = useId();
  const bodyId = `${ids}-body`;
  const head = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const nextInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<TourProgress>(EMPTY_PROGRESS);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<number | null>(null);
  // The legal strip is on screen: the panel folds to its header unless the visitor opened it there on purpose.
  const [tucked, setTucked] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  // W6-03 (CR2-R32.8): in Expo Mode the folded panel is a pill below 768 px (styles/judge-tour.css), clear of the capture.
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const p = readProgress();
    setProgress(p);
    const wide = window.matchMedia(TOUR_WIDE_QUERY).matches;
    setOpen(tourStartsOpen(mayOpen, wide, startsOpen(p, wide)));
    const locate = () => setCurrent(currentStep(window.location, mode));
    setCompact(compactTour(window.location.pathname));
    locate();
    window.addEventListener("hashchange", locate);
    // Another tab ticked a step: show the same progress here.
    const onStorage = (e: StorageEvent) => {
      if (e.key === JUDGE_TOUR_KEY) setProgress(parseProgress(e.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("hashchange", locate);
      window.removeEventListener("storage", onStorage);
    };
  }, [mode, mayOpen]);

  useEffect(() => {
    const strip = document.querySelector(".ap-legal");
    if (!strip || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      const on = entries.some((e) => e.isIntersecting);
      setTucked(on);
      if (!on) setKeepOpen(false);
    });
    io.observe(strip);
    return () => io.disconnect();
  }, []);

  const shown = open && (!tucked || keepOpen);
  const title = titleParts(progress);

  const update = (p: TourProgress) => {
    setProgress(p);
    writeProgress(p);
  };

  const toggle = () => {
    const next = !shown;
    setOpen(next);
    setKeepOpen(next && tucked);
    update({ ...progress, open: next });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || !shown) return;
    e.stopPropagation();
    setOpen(false);
    setKeepOpen(false);
    update({ ...progress, open: false });
    head.current?.focus();
  };

  /** A plain click on a step that needs a copy signs in as the owner and opens the step; other clicks follow the link. */
  const startCopy = (next: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const f = form.current;
    const input = nextInput.current;
    if (!f || !input) return;
    e.preventDefault();
    input.value = next;
    f.requestSubmit();
  };

  return (
    <aside className="ap-hud" aria-label="Judge Mode tour" data-compact={compact && !shown ? "" : undefined} onKeyDown={onKeyDown}>
      <button ref={head} type="button" className="ap-hud-head" aria-expanded={shown} aria-controls={bodyId} onClick={toggle}>
        <span>
          {title.lead}
          <span className="ap-hud-more">{title.rest}</span>
        </span>
        <span className="ap-hud-arrow" aria-hidden="true">
          {shown ? "▾" : "▴"}
        </span>
      </button>
      <div id={bodyId} className="ap-hud-body" hidden={!shown}>
        <ol className="ap-hud-steps">
          {JUDGE_TOUR_STEPS.map((s) => {
            const link = stepLink(s, mode);
            const isCurrent = current === s.n;
            const done = progress.done.includes(s.n);
            const parts = stepTextParts(s);
            const row = (
              <a className="ap-hud-link" href={link.href} aria-current={isCurrent ? "step" : undefined} onClick={link.kind === "start" ? startCopy(link.next) : undefined}>
                <span className="ap-hud-n">{s.n}.</span> {parts.lead}
              </a>
            );
            return (
              <li key={s.n}>
                <label className={isCurrent ? "ap-hud-step current" : "ap-hud-step"} data-step={s.n}>
                  <input type="checkbox" checked={done} onChange={(e) => update(setStepDone(progress, s.n, e.currentTarget.checked))} />
                  {/* W6-01 (CR2-R5.4): step 9 opens Expo Mode, and its words "Kiro Lab" are a link of their own to /lab. */}
                  {parts.also ? (
                    <span className="ap-hud-text">
                      {row} <a className="ap-hud-also" href={parts.also.href}>{parts.also.label}</a>
                    </span>
                  ) : (
                    row
                  )}
                </label>
              </li>
            );
          })}
        </ol>
        {mode === "visitor" ? <p className="ap-hud-note">{visitorNote()}</p> : null}
        {/* CR-02 W2-K4 (CR2-R31.1): time travel pills, in a demo copy only. */}
        {mode === "copy" ? <TimeTravelPills /> : null}
      </div>
      {mode === "visitor" ? (
        <form ref={form} className="ap-hud-form" method="post" action="/api/auth/demo" hidden>
          <input type="hidden" name="persona" value="owner" />
          <input ref={nextInput} type="hidden" name="next" defaultValue="" />
        </form>
      ) : null}
    </aside>
  );
}
