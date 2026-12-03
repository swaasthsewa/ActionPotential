"use client";
// The quick lead drawer (CR-02 W2-C4; CR2-R20.1, CR2-R20.3): "Add a person" on People, Pipeline and (by request) Today and the
// command palette. Progressive enhancement: before script runs the opener is a link to /people/new, the same form on its own
// page. Once script runs it is a button that opens a native <dialog> with showModal(), so the browser traps focus inside it,
// makes the page inert and closes it on Escape; focus goes back to the button. The name field is focused as it opens, and
// Enter submits the real POST to /api/people/new, which answers with the result page. The quote is regrouped the Indian way
// (4,85,000) as focus leaves it. Styles: quick-lead.css (a drawer from the right on a wide screen, the whole width on a phone).
import "./quick-lead.css";
import { useEffect, useRef, useState, type FocusEvent } from "react";
import { MAIN_ID } from "../../src/platform/ui/bar.ts";
import { focusReturnTarget, isVeilClick } from "../../src/platform/ui/modal-model.ts";
import { regroupRupees } from "../../src/modules/pipeline/deal-value.ts";
import { QUICK_LEAD_LEDE, QUICK_LEAD_TITLE } from "../../src/views/people-new.ts";
import { QuickLeadForm } from "./quick-lead-form.tsx";
import { QUICK_LEAD_BUTTON_ID, QUICK_LEAD_FALLBACK, QUOTE_FIELD, quickLeadIds } from "./quick-lead-model.ts";

export interface QuickLeadProps {
  /** The opener's words; "Add a person" by default. */
  label?: string;
  className?: string;
  /** The event whose booth QR the result shows for "Ask them to scan the booth QR" (today's event when not given). */
  eventId?: string | null;
}

const PREFIX = "quick-lead";

export function QuickLead({ label = QUICK_LEAD_TITLE, className = "btn primary", eventId }: QuickLeadProps) {
  // False on the server and on the first render in the browser, so hydration matches; true once script runs.
  const [enhanced, setEnhanced] = useState(false);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const ids = quickLeadIds(PREFIX);
  useEffect(() => setEnhanced(true), []);

  useEffect(() => {
    const d = dialog.current;
    if (!d || !open || d.open) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    d.showModal();
    document.getElementById(ids.name)?.focus();
  }, [open, ids.name]);

  const handleClose = (): void => {
    setOpen(false);
    focusReturnTarget(opener.current, document.getElementById(MAIN_ID))?.focus();
    opener.current = null;
  };

  const regroup = (e: FocusEvent<HTMLDivElement>): void => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.name === QUOTE_FIELD) t.value = regroupRupees(t.value);
  };

  if (!enhanced) {
    return (
      <a id={QUICK_LEAD_BUTTON_ID} className={className} href={QUICK_LEAD_FALLBACK}>
        {label}
      </a>
    );
  }
  return (
    <>
      <button id={QUICK_LEAD_BUTTON_ID} type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {label}
      </button>
      <dialog
        ref={dialog}
        className="ap-modal quick-lead-drawer"
        aria-labelledby={ids.title}
        onClose={handleClose}
        onClick={(e) => {
          if (isVeilClick(e.target, dialog.current)) dialog.current?.close();
        }}
      >
        <div className="ap-modal-panel" onBlur={regroup}>
          <div className="ap-modal-head">
            <h2 id={ids.title} className="ap-modal-title">
              {QUICK_LEAD_TITLE}
            </h2>
            <button type="button" className="btn line sm ap-modal-close" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </div>
          <p className="small muted quick-lead-lede">{QUICK_LEAD_LEDE}</p>
          {open ? <QuickLeadForm idPrefix={PREFIX} eventId={eventId ?? null} /> : null}
        </div>
      </dialog>
    </>
  );
}

/**
 * A second "Add a person" on the same page (an empty state): it presses the page's drawer button, so one drawer serves both.
 * Without script, or when the page has no drawer, it is the link to /people/new.
 */
export function QuickLeadOpener({ label = QUICK_LEAD_TITLE, className = "btn line" }: { label?: string; className?: string }) {
  const [enhanced, setEnhanced] = useState(false);
  useEffect(() => setEnhanced(true), []);
  if (!enhanced) {
    return (
      <a className={className} href={QUICK_LEAD_FALLBACK}>
        {label}
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      onClick={(e) => {
        const main = document.getElementById(QUICK_LEAD_BUTTON_ID);
        if (main instanceof HTMLButtonElement) {
          // The drawer hands focus back to whatever opened it: this button.
          e.currentTarget.focus();
          main.click();
        } else {
          window.location.assign(QUICK_LEAD_FALLBACK);
        }
      }}
    >
      {label}
    </button>
  );
}
