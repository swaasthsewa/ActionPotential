"use client";
// The Approval desk's keyboard shortcuts (CR-02 W2-B6; CR2-R19.3), a client island around the server-rendered list of open
// drafts. J and K move between drafts, A approves, E edits, S skips. The key map and every rule are in desk-keys-model.ts
// (unit tested); this file only reads the DOM and acts.
// The approach, for assistive technology: one keydown listener on this container, never a global single-letter handler, so a
// key acts only when focus is already on the desk. A screen reader in browse mode keeps its own letter keys (they never reach
// the page); text fields, selects, contenteditable, ARIA widgets that use letters, open dialogs and modifier keys are left
// alone (isTypingTarget, deskCommand). Each action presses the draft's own Approve or Skip button or opens its Edit
// disclosure, so the server's checks are the same as for a click. Without script nothing changes: the buttons work as before,
// and the hint and the "Keyboard shortcuts" list are not shown, because the keys would do nothing.
// Each draft card carries data-desk-card and tabIndex -1 (app/approvals/page.tsx), so J and K can move focus to it.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { DESK_KEYS_HINT, DESK_SHORTCUTS, deskCommand, deskStep, type CardAbilities } from "./desk-keys-model.ts";

const APPROVE = 'button[value="approve"]:not([disabled])';
const SKIP = 'button[value="skip"]:not([disabled])';
const EDIT = "details[data-desk-edit]";

function abilities(card: HTMLElement): CardAbilities {
  return { approve: card.querySelector(APPROVE) !== null, edit: card.querySelector(EDIT) !== null, skip: card.querySelector(SKIP) !== null };
}

export function DeskKeys({ children }: { children: ReactNode }) {
  const hintId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [enhanced, setEnhanced] = useState(false);
  const [said, setSaid] = useState("");
  useEffect(() => setEnhanced(true), []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const t = e.target instanceof HTMLElement ? e.target : null;
    const command = deskCommand({
      key: e.key,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      isComposing: e.nativeEvent.isComposing,
      repeat: e.repeat,
      defaultPrevented: e.defaultPrevented,
      target: t
        ? {
            tagName: t.tagName,
            type: (t.getAttribute("type") ?? "").toLowerCase(),
            role: (t.getAttribute("role") ?? "").toLowerCase(),
            isContentEditable: t.isContentEditable,
            inDialog: t.closest("dialog[open]") !== null,
          }
        : null,
    });
    if (!command || !root.current) return;
    const cards = [...root.current.querySelectorAll<HTMLElement>("[data-desk-card]")];
    const here = t?.closest<HTMLElement>("[data-desk-card]") ?? null;
    const current = here ? cards.indexOf(here) : -1;
    const step = deskStep(command, current, cards.length, here ? abilities(here) : null);
    e.preventDefault();
    if (step.kind === "focus") {
      cards[step.index]?.focus();
      setSaid(step.words ?? "");
    } else if (step.kind === "say") {
      setSaid(step.words);
    } else if (here) {
      setSaid("");
      if (step.command === "edit") {
        const details = here.querySelector<HTMLDetailsElement>(EDIT);
        if (details) {
          details.open = true;
          const box = details.querySelector<HTMLTextAreaElement>("textarea");
          if (box) {
            box.focus();
            // The caret goes to the end of the text, so typing continues the draft rather than starting it.
            box.setSelectionRange(box.value.length, box.value.length);
          }
        }
      } else {
        here.querySelector<HTMLButtonElement>(step.command === "approve" ? APPROVE : SKIP)?.click();
      }
    }
  };

  return (
    // The listener is on this wrapper only (see the header); the focusable parts are the cards and their controls inside it.
    <div ref={root} className="desk-keys" onKeyDown={onKeyDown}>
      {enhanced ? (
        <div className="desk-keys-help">
          <p id={hintId} className="small muted">
            {DESK_KEYS_HINT}
          </p>
          <details className="desk-keys-list">
            <summary>Keyboard shortcuts</summary>
            <dl>
              {DESK_SHORTCUTS.map((s) => (
                <div key={s.key}>
                  <dt>
                    <kbd>{s.key}</kbd>
                  </dt>
                  <dd>{s.words}</dd>
                </div>
              ))}
            </dl>
            <p className="small muted">
              Tab to a draft or one of its buttons first. The keys do nothing while you type in a box, while a dialog is open, or
              with Ctrl, Alt, Shift or Cmd held. Screen reader users: switch to focus mode on the desk for the keys to reach it.
            </p>
          </details>
        </div>
      ) : null}
      <p className="visually-hidden" aria-live="polite">
        {said}
      </p>
      {children}
    </div>
  );
}
