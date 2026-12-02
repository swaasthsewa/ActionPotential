"use client";
// The outcome strip's dialogs on the Approval Desk (CR-01 task 20.3, CR1-R32.2; Addendum 15.14 D4). Progressive enhancement:
// the server renders each form inside a <details> disclosure, so "They replied", "Won deal" and "Lost" work without script;
// once the page runs script, the same form moves into a Modal (components/shell/modal.tsx, a native <dialog>) opened by a
// button. Either way the form is a real POST to /api/drafts/[id]/outcome. Typed text is only ever a textarea value.
import { useEffect, useState, type ReactNode } from "react";
import { ModalButton } from "../shell/modal.tsx";

export function OutcomeDialog({ label, title, className, children }: { label: string; title: string; className: string; children: ReactNode }) {
  // False on the server and on the first render in the browser, so hydration matches; true once script runs.
  const [enhanced, setEnhanced] = useState(false);
  useEffect(() => setEnhanced(true), []);
  if (!enhanced) {
    return (
      <details className="outcome-inline">
        <summary className={className}>{label}</summary>
        <div className="outcome-inline-body">{children}</div>
      </details>
    );
  }
  return (
    <ModalButton label={label} title={title} className={className}>
      {children}
    </ModalButton>
  );
}

/** A required textarea with a character counter. Without script the hint states the limit instead of a live count. */
export function CountedTextarea({ id, name, label, max, rows, hint }: { id: string; name: string; label: string; max: number; rows: number; hint?: string }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => setCount(0), []);
  const countId = `${id}-count`;
  const hintId = `${id}-hint`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint ? (
        <p id={hintId} className="small muted">
          {hint}
        </p>
      ) : null}
      <textarea
        id={id}
        name={name}
        required
        maxLength={max}
        rows={rows}
        aria-describedby={hint ? `${hintId} ${countId}` : countId}
        onInput={(e) => setCount(e.currentTarget.value.length)}
      />
      <p id={countId} className="small muted outcome-count">
        {count === null ? `Up to ${max} characters.` : `${count} of ${max} characters`}
      </p>
    </div>
  );
}
