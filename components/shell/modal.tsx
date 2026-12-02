"use client";
// Modal (task 15.2, CR1-R18.3, Addendum 15.3), built on the native <dialog> opened with showModal(): the browser traps
// focus inside it, makes the rest of the page inert and closes it on Esc. This component adds the title, a Close button,
// closing on a click on the blurred veil (::backdrop), and returns focus to the element that opened it. The rules are in
// src/platform/ui/modal-model.ts. Styles: .ap-modal in styles/chrome.css (560 px panel, --r-xl, at most 85% of the
// viewport high).
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MAIN_ID } from "../../src/platform/ui/bar.ts";
import { dialogStep, focusReturnTarget, isVeilClick } from "../../src/platform/ui/modal-model.ts";

const fallbackFocus = (): HTMLElement | null => document.getElementById(MAIN_ID);

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const step = dialogStep(open, d.open);
    if (step === "show") {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
    } else if (step === "close") {
      d.close();
    }
  }, [open]);

  // Removed while open (for example by a navigation): still hand focus back.
  useEffect(
    () => () => {
      if (opener.current) focusReturnTarget(opener.current, fallbackFocus())?.focus();
    },
    [],
  );

  // The dialog's close event fires for Esc, the Close button, a veil click and a close from the `open` prop alike.
  const handleClose = (): void => {
    const target = focusReturnTarget(opener.current, fallbackFocus());
    opener.current = null;
    target?.focus();
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="ap-modal"
      aria-labelledby={titleId}
      onClose={handleClose}
      onClick={(e) => {
        if (isVeilClick(e.target, dialog.current)) dialog.current?.close();
      }}
    >
      <div className="ap-modal-panel">
        <div className="ap-modal-head">
          <h2 id={titleId} className="ap-modal-title">
            {title}
          </h2>
          <button type="button" className="btn line sm ap-modal-close" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div className="ap-modal-body">{children}</div>
      </div>
    </dialog>
  );
}

/** A button that opens a Modal. The label and the body may be server-rendered. */
export function ModalButton({ label, title, className, children }: { label: ReactNode; title: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {label}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        {children}
      </Modal>
    </>
  );
}
